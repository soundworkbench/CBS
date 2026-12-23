// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ARCHITECTURE_VIEWS } from '../src/shared/legacy/architecture-version';
import { architectureGraph } from '../src/shared/architecture-graph';
import type { TechTree } from '../src/shared/panels';
import { companyArchitecture } from '../src/server/workbench/products';
import { ApiContext, planningApi } from '../src/client/api';
import { ArchitecturePanel } from '../src/client/panels/Architecture';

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

const emptyOwner = { counts: { added: 0, changed: 0, removed: 0, stale: 0, total: 0 }, nodes: [], stale: [] };
const node = (kind: string, id: string, name: string, extra: Record<string, unknown> = {}) => ({
  kind, id, name, links: [], platforms: [], parent: null, note: '', status: '', ...extra,
});

function mount(element: React.ReactElement, data: Record<string, unknown>, failActions: string[] = []) {
  const request = vi.fn(async ({ url }: { url: string }) => {
    const action = url.split(':').at(-1)!;
    if (failActions.includes(action)) throw new Error('simulated failure');
    return { data: { data: data[action] } };
  });
  const view = render(<ApiContext.Provider value={planningApi({ request })}>{element}</ApiContext.Provider>);
  return { request, ...view };
}

it('shows platform names and order on the company diagram', async () => {
  const productLines = [
    { code: 'L4', label: '新丁线', view: 'line4', prefix: 'P4' },
    { code: 'X', label: '新增线', view: 'x', prefix: 'X' },
    { code: 'L2', label: '新乙线', view: 'line2', prefix: 'P2' },
  ];
  mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    productLines,
    companyArchitecture: [...productLines].reverse().map(({ view }) => ({
      view, architecture: { baseline: [node('family', view, view)], owner: emptyOwner, revision: 1 },
    })),
  });
  const region = await screen.findByRole('region', { name: '细腰架构' });
  const buttons = region.querySelectorAll('button[data-kind="line"]');
  expect([...buttons].map(button => button.textContent)).toEqual(productLines.map(line => line.label));
  const titles = region.querySelectorAll('[data-layer="product"] .plan-waist-card-title');
  expect([...titles].map(title => title.textContent)).toEqual(productLines.map(line => line.label));
});

it('orders companyArchitecture strictly by ARCHITECTURE_VIEWS on both server and client', async () => {
  const scrambledViews = ['line4', 'line2', 'line5', 'line1', 'line3'];
  const mockQuery = vi.fn(async () =>
    scrambledViews.map((view, index) => ({
      view,
      baseline: [
        node('family', `F-${view}`, `产品族-${view}`, { platforms: [`P-${view}`] }),
        node('platform', `P-${view}`, `平台-${view}`, { links: [`cbb:CBB-${view}`] }),
        node('cbb', `CBB-${view}`, `模块-${view}`),
      ],
      ops: [],
      revision: index + 1,
    })),
  );

  const serverResult = await companyArchitecture(mockQuery as never);
  const expectedViews = ARCHITECTURE_VIEWS.map(item => item.view);
  const expectedLabels = ARCHITECTURE_VIEWS.map(item => item.label);
  expect(serverResult.map(item => item.view)).toEqual(expectedViews);

  // Even if client receives scrambled data, it still sorts by ARCHITECTURE_VIEWS
  const scrambledClientData = [serverResult[3], serverResult[1], serverResult[4], serverResult[0], serverResult[2]];
  mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: scrambledClientData,
  });

  const region = await screen.findByRole('region', { name: '细腰架构' });
  const sections = [...region.querySelectorAll<HTMLElement>('section.plan-waist-layer')];

  // Layer 3 (产品类): 5 columns in ARCHITECTURE_VIEWS order
  const productCols = [...sections[2].querySelectorAll<HTMLElement>('.plan-waist-product-card')];
  expect(productCols.map(el => el.dataset.groupView)).toEqual(expectedViews);
  expect(productCols.map(el => el.querySelector('.plan-waist-card-title')?.textContent)).toEqual(expectedLabels);

  // Layer 4 (产品线): 5 waist cards in ARCHITECTURE_VIEWS order
  const waistButtons = within(sections[3]).getAllByRole('button');
  expect(waistButtons.map(el => el.getAttribute('aria-label'))).toEqual(expectedLabels);

  // Layer 5 (CBB): 5 columns in ARCHITECTURE_VIEWS order
  const cbbCols = [...sections[4].querySelectorAll<HTMLElement>('.plan-waist-product-card')];
  expect(cbbCols.map(el => el.dataset.groupView)).toEqual(expectedViews);
  expect(cbbCols.map(el => el.querySelector('.plan-waist-card-title')?.textContent)).toEqual(expectedLabels);
});

it('filters NEW- classifications and CBB-SAP- parts in company view, merges same-id groups by majority name, and preserves single-line view intact', async () => {
  const line1Baseline = [
    node('industry_group', 'IG1', '消费电子'),
    node('industry', 'I1', '手机终端', { parent: 'IG1', links: ['application:A1-1'] }),
    node('industry', 'NEW-I-DUP', '局部消费子项', { parent: 'IG1', links: ['application:NEW-A1'] }),
    node('industry_group', 'NEW-IG-LOCAL', '线内自建行业组'),
    node('industry', 'NEW-I-LOCAL', '线内自建行业', { parent: 'NEW-IG-LOCAL', links: ['application:NEW-A1'] }),
    node('application_group', 'A1', '旧称应用组'),
    node('application', 'A1-1', '子应用一', { parent: 'A1', links: ['family:F1'] }),
    node('application_group', 'NEW-AG-LOCAL', '线内自建应用组'),
    node('application', 'NEW-A1', '线内自建应用', { parent: 'NEW-AG-LOCAL', links: ['family:F1-LOCAL'] }),
    node('family', 'F1', '标准产品族', { platforms: ['P1'] }),
    node('family', 'F1-LOCAL', '自建分类挂接产品族', { platforms: ['P1'], status: '规划中' }),
    node('system', 'S1', '整机一', { parent: 'F1' }),
    node('platform', 'P1', '甲线平台', { links: ['cbb:CBB-CONCEPT-1', 'cbb:CBB-SAP-90001'] }),
    node('cbb', 'CBB-CONCEPT-1', '通用采集模块', { links: ['tech_platform:TP1'] }),
    node('cbb', 'CBB-SAP-90001', 'BOM半成品料号A', { links: ['tech_platform:TP1'] }),
    node('tech_platform', 'TP1', '声学算法平台', { links: ['core_tech:CT1'] }),
    node('core_tech', 'CT1', '核心声学算法'),
  ];
  const line2Baseline = [
    node('industry_group', 'IG1', '消费电子'),
    node('industry', 'I2', '穿戴终端', { parent: 'IG1', links: ['application:A1-2'] }),
    node('application_group', 'A1', '规范应用组'),
    node('application', 'A1-2', '子应用二', { parent: 'A1', links: ['family:F2'] }),
    node('family', 'F2', '乙线产品族', { platforms: ['P2'] }),
    node('system', 'S2', '整机二', { parent: 'F2' }),
    node('platform', 'P2', '乙线平台', { links: ['cbb:CBB-CONCEPT-2'] }),
    node('cbb', 'CBB-CONCEPT-2', '通用供电模块'),
  ];
  const line3Baseline = [
    node('industry_group', 'IG1', '消费电子'),
    node('application_group', 'A1', '规范应用组'),
    node('application', 'A1-3', '子应用三', { parent: 'A1', links: ['family:F3'] }),
    node('family', 'F3', '丙线产品族', { platforms: ['P3'] }),
    node('platform', 'P3', '丙线平台'),
  ];

  const companyData = [
    { view: 'line1', architecture: { baseline: line1Baseline, owner: emptyOwner, revision: 1 } },
    { view: 'line2', architecture: { baseline: line2Baseline, owner: emptyOwner, revision: 1 } },
    { view: 'line3', architecture: { baseline: line3Baseline, owner: emptyOwner, revision: 1 } },
  ];

  // Graph-level verification for company=true
  const companyGraph = architectureGraph(companyData as never, 'baseline', { company: true });
  expect(companyGraph.nodes.some(item => item.id.startsWith('NEW-'))).toBe(false);
  expect(companyGraph.nodes.some(item => item.id.startsWith('CBB-SAP-'))).toBe(false);

  // Same-id application_group A1 merged into 1 node with majority name "规范应用组" (2 votes vs 1 vote) and all 3 children preserved
  const appGroups = companyGraph.nodes.filter(item => item.kind === 'application_group');
  expect(appGroups).toHaveLength(1);
  expect(appGroups[0].id).toBe('A1');
  expect(appGroups[0].name).toBe('规范应用组');
  const apps = companyGraph.nodes.filter(item => item.kind === 'application');
  expect(apps.map(item => item.name).sort()).toEqual(['子应用一', '子应用三', '子应用二']);
  expect(apps.every(item => item.parent === 'A1')).toBe(true);

  // Family originally linked from NEW-A1 is still retained under line1
  const localFamily = companyGraph.nodes.find(item => item.id === 'F1-LOCAL');
  expect(localFamily?.view).toBe('line1');

  // UI verification for company view
  const { unmount } = mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: companyData,
  });
  const companyRegion = await screen.findByRole('region', { name: '细腰架构' });
  const companySections = [...companyRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];

  expect(within(companySections[0]).queryByRole('button', { name: '线内自建行业组' })).toBeNull();
  expect(within(companySections[0]).queryByRole('button', { name: '局部消费子项' })).toBeNull();
  expect(within(companySections[1]).queryByRole('button', { name: '线内自建应用组' })).toBeNull();
  expect(within(companySections[1]).queryByRole('button', { name: '旧称应用组' })).toBeNull();
  expect(within(companySections[1]).getAllByRole('button', { name: '规范应用组' })).toHaveLength(1);
  expect(within(companySections[1]).getByRole('button', { name: '子应用一' })).toBeTruthy();
  expect(within(companySections[1]).getByRole('button', { name: '子应用二' })).toBeTruthy();
  expect(within(companySections[1]).getByRole('button', { name: '子应用三' })).toBeTruthy();
  expect(within(companySections[2]).getByRole('button', { name: '自建分类挂接产品族' })).toBeTruthy();
  expect(within(companySections[4]).getByRole('button', { name: '通用采集模块' })).toBeTruthy();
  expect(within(companySections[4]).getByRole('button', { name: '通用供电模块' })).toBeTruthy();
  expect(within(companySections[4]).queryByRole('button', { name: 'BOM半成品料号A' })).toBeNull();
  unmount();

  // Single-line view preserves ALL NEW- classifications and CBB-SAP- parts intact
  mount(<ArchitecturePanel path="/planning/products/architecture/line1" />, {
    architecture: { baseline: line1Baseline, owner: emptyOwner, revision: 1 },
  });
  const lineRegion = await screen.findByRole('region', { name: '细腰架构' });
  const lineSections = [...lineRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];
  expect(within(lineSections[0]).getByRole('button', { name: '线内自建行业组' })).toBeTruthy();
  expect(within(lineSections[0]).getByRole('button', { name: '局部消费子项' })).toBeTruthy();
  expect(within(lineSections[1]).getByRole('button', { name: '线内自建应用组' })).toBeTruthy();
  expect(within(lineSections[1]).getByRole('button', { name: '旧称应用组' })).toBeTruthy();
  expect(within(lineSections[4]).getByRole('button', { name: 'BOM半成品料号A' })).toBeTruthy();
  expect(within(lineSections[4]).getByRole('button', { name: '通用采集模块' })).toBeTruthy();
});

it('consumes techTree in company view for tech platforms and domain-grouped core technologies with highlighting, drawer, and fallback', async () => {
  const companyData = [
    {
      view: 'line1',
      architecture: {
        baseline: [
          node('family', 'F1', '甲线产品族', { platforms: ['P1'] }),
          node('system', 'S1', '甲线整机', { parent: 'F1' }),
          node('platform', 'P1', '甲线平台', { links: ['cbb:C1'] }),
          node('cbb', 'C1', '通用采集卡', { links: ['tech_platform:TP-1'] }),
          node('tech_platform', 'TP-1', '采集硬件平台', { links: ['core_tech:CT-1'] }),
          node('core_tech', 'CT-1', '低噪采集技术'),
        ],
        owner: emptyOwner,
        revision: 1,
      },
    },
    {
      view: 'line2',
      architecture: {
        baseline: [
          node('family', 'F2', '乙线产品族', { platforms: ['P2'] }),
          node('system', 'S2', '乙线整机', { parent: 'F2' }),
          node('platform', 'P2', '乙线平台', { links: ['cbb:C2'] }),
          node('cbb', 'C2', '边缘计算模块', { links: ['tech_platform:L2-TP-LOCAL'] }),
          node('tech_platform', 'L2-TP-LOCAL', '线级算法底座', { links: ['core_tech:L2-CT-LOCAL'] }),
          node('core_tech', 'L2-CT-LOCAL', '智能诊断算法'),
        ],
        owner: emptyOwner,
        revision: 1,
      },
    },
  ];

  const techTree: TechTree = {
    platforms: [
      { id: 'TP-1', name: '公司采集硬件平台', scope: '面向多产线共用的采集硬件底座', productCount: 5, technologies: ['低噪采集技术'] },
      { id: 'TP-2', name: '公司智能算法平台', scope: '统一算法研发与推理底座', productCount: 3, technologies: ['智能诊断算法', '下一代自适应算法'] },
    ],
    domains: [
      {
        id: 'TD-1',
        name: '传感与采集域',
        technologies: [
          { id: 'CT-1', name: '低噪采集技术', statuses: ['已成熟'], trl: 8, subtechnologies: [] },
        ],
      },
      {
        id: 'TD-2',
        name: '算法与智能域',
        technologies: [
          { id: 'CT-2', name: '智能诊断算法', statuses: ['需迭代'], trl: 6, subtechnologies: [] },
          { id: 'CT-3', name: '下一代自适应算法', statuses: ['规划方向'], subtechnologies: [] },
        ],
      },
    ],
  };

  const { unmount } = mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: companyData,
    techTree,
  });

  const region = await screen.findByRole('region', { name: '细腰架构' });
  const sections = [...region.querySelectorAll<HTMLElement>('section.plan-waist-layer')];

  // Layer 6 renders company techTree.platforms
  expect(await within(sections[5]).findByRole('button', { name: '公司采集硬件平台' })).toBeTruthy();
  expect(within(sections[5]).getByRole('button', { name: '公司智能算法平台' })).toBeTruthy();

  // Layer 7 renders domain cards grouped by techTree.domains with 规划方向 badge
  const domainCards = [...sections[6].querySelectorAll<HTMLElement>('.plan-waist-domain-card')];
  expect(domainCards.map(el => el.dataset.domainId)).toEqual(['TD-1', 'TD-2']);
  expect(domainCards.map(el => el.querySelector('.plan-waist-card-title')?.textContent)).toEqual(['传感与采集域', '算法与智能域']);
  expect(within(sections[6]).getByRole('button', { name: '低噪采集技术' })).toBeTruthy();
  expect(within(sections[6]).getByRole('button', { name: '智能诊断算法' })).toBeTruthy();
  expect(within(sections[6]).getByRole('button', { name: '下一代自适应算法' })).toBeTruthy();
  const plannedPill = within(sections[6]).getByText('规划方向');
  expect(plannedPill.dataset.tone).toBe('info');

  // Clicking a company techTree platform highlights linked product line, family, and core tech, and opens detail drawer
  fireEvent.click(within(sections[5]).getByRole('button', { name: '公司智能算法平台' }));
  const tpDialog = screen.getByRole('dialog', { name: '公司智能算法平台' });
  expect(tpDialog.textContent).toContain('统一算法研发与推理底座');
  fireEvent.click(within(tpDialog).getByRole('button', { name: '关闭详情' }));

  expect(within(sections[3]).getByRole('button', { name: '乙线' }).dataset.related).toBe('true');
  expect(within(sections[2]).getByRole('button', { name: '乙线产品族' }).dataset.related).toBe('true');
  expect(within(sections[6]).getByRole('button', { name: '智能诊断算法' }).dataset.related).toBe('true');
  expect(within(sections[6]).getByRole('button', { name: '下一代自适应算法' }).dataset.related).toBe('true');
  expect(within(sections[3]).getByRole('button', { name: '甲线' }).dataset.dimmed).toBe('true');

  // Clicking a domain core tech highlights linked tech platform and product line and opens detail drawer
  fireEvent.click(within(sections[6]).getByRole('button', { name: '低噪采集技术' }));
  const ctDialog = screen.getByRole('dialog', { name: '低噪采集技术' });
  expect(ctDialog.textContent).toContain('传感与采集域');
  fireEvent.click(within(ctDialog).getByRole('button', { name: '关闭详情' }));

  expect(within(sections[5]).getByRole('button', { name: '公司采集硬件平台' }).dataset.related).toBe('true');
  expect(within(sections[3]).getByRole('button', { name: '甲线' }).dataset.related).toBe('true');
  expect(within(sections[3]).getByRole('button', { name: '乙线' }).dataset.dimmed).toBe('true');
  unmount();

  // Fallback when techTree fails to load: gracefully renders deduplicated graph nodes without blocking
  mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: companyData,
  }, ['techTree']);
  const fallbackRegion = await screen.findByRole('region', { name: '细腰架构' });
  const fallbackSections = [...fallbackRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];
  expect(within(fallbackSections[5]).getByRole('button', { name: '采集硬件平台' })).toBeTruthy();
  expect(within(fallbackSections[6]).getByRole('button', { name: '低噪采集技术' })).toBeTruthy();
  expect(fallbackSections[6].querySelectorAll('.plan-waist-domain-card')).toHaveLength(0);
});

it('re-attaches dotted sub-items under filtered NEW- parent groups to canonical parents in company view without orphan columns while preserving single-line view', async () => {
  const line1Baseline = [
    node('industry_group', 'I1', '智能制造'),
    node('industry', 'I1.1', '标准产线', { parent: 'I1', links: ['application:A7.1'] }),
    node('industry_group', 'NEW-IG-CUSTOM', '线内自建行业组'),
    node('industry', 'I1.2', '回挂子行业', { parent: 'NEW-IG-CUSTOM', links: ['application:A7.7'] }),
    node('application_group', 'A7', '通用检测应用'),
    node('application', 'A7.1', '标准子应用', { parent: 'A7', links: ['family:F1'] }),
    node('application_group', 'NEW-AG-CUSTOM', '线内自建应用组'),
    node('application', 'A7.7', '回挂子应用', { parent: 'NEW-AG-CUSTOM', links: ['family:F7'] }),
    node('family', 'F1', '标准产品族', { platforms: ['P1'] }),
    node('family', 'F7', '回挂关联产品族', { platforms: ['P7'] }),
    node('platform', 'P1', '甲线标准平台'),
    node('platform', 'P7', '甲线扩展平台'),
  ];
  const line2Baseline = [
    node('application_group', 'A1', '声学测量'),
    node('application', 'A1.1', '声场测试', { parent: 'A1', links: ['family:F2'] }),
    node('family', 'F2', '乙线产品族', { platforms: ['P2'] }),
    node('platform', 'P2', '乙线平台'),
  ];

  const companyData = [
    { view: 'line1', architecture: { baseline: line1Baseline, owner: emptyOwner, revision: 1 } },
    { view: 'line2', architecture: { baseline: line2Baseline, owner: emptyOwner, revision: 1 } },
  ];

  // Graph-level verification for company=true
  const companyGraph = architectureGraph(companyData as never, 'baseline', { company: true });
  expect(companyGraph.nodes.some(item => item.id.startsWith('NEW-'))).toBe(false);

  const reattachedApp = companyGraph.nodes.find(item => item.kind === 'application' && item.id === 'A7.7');
  const canonicalAppGroup = companyGraph.nodes.find(item => item.kind === 'application_group' && item.id === 'A7');
  const linkedFamily = companyGraph.nodes.find(item => item.kind === 'family' && item.id === 'F7');
  const reattachedInd = companyGraph.nodes.find(item => item.kind === 'industry' && item.id === 'I1.2');
  const canonicalIndGroup = companyGraph.nodes.find(item => item.kind === 'industry_group' && item.id === 'I1');

  expect(reattachedApp?.parent).toBe('A7');
  expect(reattachedApp?.connections).toContain(canonicalAppGroup!.key);
  expect(reattachedInd?.parent).toBe('I1');
  expect(reattachedInd?.connections).toContain(canonicalIndGroup!.key);

  // Full trace chain preserved across re-attached parent and downstream/upstream links
  const appTrace = companyGraph.trace(reattachedApp!);
  expect(appTrace.has(canonicalAppGroup!)).toBe(true);
  expect(appTrace.has(linkedFamily!)).toBe(true);
  expect(appTrace.has(reattachedInd!)).toBe(true);
  expect(appTrace.has(canonicalIndGroup!)).toBe(true);

  // Fallback to orphan when dotted prefix has no matching retained parent group
  const orphanData = [
    {
      view: 'line1',
      architecture: {
        baseline: [
          node('application_group', 'A7', '通用检测应用'),
          node('application_group', 'NEW-AG-CUSTOM', '线内自建应用组'),
          node('application', 'A99.1', '无匹配父组子项', { parent: 'NEW-AG-CUSTOM' }),
        ],
        owner: emptyOwner,
        revision: 1,
      },
    },
  ];
  const orphanGraph = architectureGraph(orphanData as never, 'baseline', { company: true });
  expect(orphanGraph.nodes.find(item => item.id === 'A99.1')?.parent).toBeNull();

  // UI verification for company view: zero untitled orphan columns, A7.7 rendered inside A7 column
  const { unmount } = mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: companyData,
  });
  const companyRegion = await screen.findByRole('region', { name: '细腰架构' });
  const companySections = [...companyRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];

  const appCols = [...companySections[1].querySelectorAll<HTMLElement>('.plan-waist-col')];
  expect(appCols).toHaveLength(2);
  expect(appCols.every(col => col.querySelector('.plan-waist-col-head') !== null)).toBe(true);
  const a7Col = appCols.find(col => within(col).queryByRole('button', { name: '通用检测应用' }));
  expect(a7Col).toBeTruthy();
  expect(within(a7Col!).getByRole('button', { name: '标准子应用' })).toBeTruthy();
  expect(within(a7Col!).getByRole('button', { name: '回挂子应用' })).toBeTruthy();

  const indCols = [...companySections[0].querySelectorAll<HTMLElement>('.plan-waist-col')];
  expect(indCols).toHaveLength(1);
  expect(indCols[0].querySelector('.plan-waist-col-head')).not.toBeNull();
  expect(within(indCols[0]).getByRole('button', { name: '回挂子行业' })).toBeTruthy();
  unmount();

  // Single-line view (company=false) preserves NEW- parent group and original parent link intact
  const lineGraph = architectureGraph([companyData[0]] as never, 'baseline', { company: false });
  expect(lineGraph.nodes.find(item => item.id === 'NEW-AG-CUSTOM')).toBeTruthy();
  expect(lineGraph.nodes.find(item => item.id === 'A7.7')?.parent).toBe('NEW-AG-CUSTOM');

  mount(<ArchitecturePanel path="/planning/products/architecture/line1" />, {
    architecture: { baseline: line1Baseline, owner: emptyOwner, revision: 1 },
  });
  const lineRegion = await screen.findByRole('region', { name: '细腰架构' });
  const lineSections = [...lineRegion.querySelectorAll<HTMLElement>('section.plan-waist-layer')];
  const lineAppCols = [...lineSections[1].querySelectorAll<HTMLElement>('.plan-waist-col')];
  const newCol = lineAppCols.find(col => within(col).queryByRole('button', { name: '线内自建应用组' }));
  expect(newCol).toBeTruthy();
  expect(within(newCol!).getByRole('button', { name: '回挂子应用' })).toBeTruthy();
});

it('falls back to original graph core_tech nodes when techTree.domains is non-empty but all technologies arrays are empty', async () => {
  const companyData = [
    {
      view: 'line1',
      architecture: {
        baseline: [
          node('family', 'F1', '甲线产品族', { platforms: ['P1'] }),
          node('platform', 'P1', '甲线平台', { links: ['cbb:C1'] }),
          node('cbb', 'C1', '通用采集卡', { links: ['tech_platform:TP-1'] }),
          node('tech_platform', 'TP-1', '采集硬件平台', { links: ['core_tech:CT-1'] }),
          node('core_tech', 'CT-1', '低噪采集技术'),
        ],
        owner: emptyOwner,
        revision: 1,
      },
    },
  ];
  const emptyTechDomainsTree: TechTree = {
    platforms: [],
    domains: [
      { id: 'TD-1', name: '传感与采集域', technologies: [] },
      { id: 'TD-2', name: '算法与智能域', technologies: [] },
    ],
  };

  // Graph-level verification
  const graph = architectureGraph(companyData as never, 'baseline', { company: true, techTree: emptyTechDomainsTree });
  const coreTechs = graph.nodes.filter(item => item.kind === 'core_tech');
  expect(coreTechs.map(item => item.name)).toEqual(['低噪采集技术']);

  // UI-level verification
  mount(<ArchitecturePanel path="/planning/products/architecture" />, {
    companyArchitecture: companyData,
    techTree: emptyTechDomainsTree,
  });
  const region = await screen.findByRole('region', { name: '细腰架构' });
  const sections = [...region.querySelectorAll<HTMLElement>('section.plan-waist-layer')];
  expect(within(sections[6]).getByRole('button', { name: '低噪采集技术' })).toBeTruthy();
  expect(sections[6].querySelectorAll('.plan-waist-domain-card')).toHaveLength(0);
  expect(within(sections[6]).queryByText('暂无匹配节点')).toBeNull();
});
