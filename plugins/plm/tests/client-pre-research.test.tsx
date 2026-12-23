// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { APIClientLike } from '@nocobase/client';
import { registerRdShell } from '../src/client';
import { buildRdShellDomain, type RdShellRegistry, type RdViewer } from '../src/shared/shell-domain';
import {
  fetchPreResearchTopicDetail,
  mapPreResearchCategoryLabel,
  normalizeRoadmapSteps,
} from '../src/client/pre-research/preResearchApi';
import { PreResearchWorkspace } from '../src/client/pre-research/PreResearchWorkspace';
import { PreResearchTopicDetailPage } from '../src/client/pre-research/PreResearchTopicDetailPage';
import { PreResearchMarkdown, parseMarkdownDocument } from '../src/client/pre-research/PreResearchMarkdown';
import { PRE_RESEARCH_CSS } from '../src/client/pre-research/preResearch.theme';
import { LegacyNavigation } from '../src/client/components/Sidebar';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { legacyRdTarget, readInitialRoute } from '../src/client/components/workbenchRoutes';
import { chooseOption, inspectOptions } from './rd-select';

vi.mock('@nocobase/client', () => ({ Plugin: class {}, useAPIClient: () => null }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const SYNTHETIC_OVERVIEW = {
  topics: [
    {
      topic_key: 'DEMO-CHIP-01',
      title: 'DEMO-CHIP-01 低功耗模拟前端预研',
      domain: 'chip',
      trl_stage: 'TRL 4',
      status_badge: '签核中',
      summary: '面向下一代工业便携传感终端的超低噪声集成模拟前端架构验证。',
      metrics_json: JSON.stringify([
        { label: '等效输入噪声', value: '1.8 uVrms', status: 'measured' },
        { label: '静态功耗', value: '1.4 mW', status: 'signoff' },
        { label: '动态范围', value: '112 dB', status: 'measured' },
        { label: '极限共模抑制', value: '98 dB', target: '>= 95 dB', status_label: '概念边界', note: '余量 3 dB' },
      ]),
      stage_steps_json: JSON.stringify(['链路建模', '仿真边界', '版图寄生复核', '实测签核', '移交归档']),
      core_file_count: 3,
      core_total_bytes: '18874368',
      html_count: 1,
      patent_summary: '核心卡位 2 项',
      blind_review_summary: '3 席盲审已收敛',
    },
    {
      topicKey: 'DEMO-SENSOR-01',
      title: 'DEMO-SENSOR-01 高频阵列器件预研',
      domain: 'sensor',
      domainLabel: '传感器件',
      trl: 'TRL 3',
      stage: '机理验证',
      statusLabel: '风险关注',
      positioning: '宽频带微加工阵列器件结构与抗温漂封装工艺探索。',
      coreMetrics: [
        { label: '工作带宽', value: '20-120 kHz', status: 'measured' },
        { label: '灵敏度一致性', value: '+/- 0.8 dB', status: 'concept' },
        { label: '温漂系数', value: '0.02 dB/C', status: 'measured' },
      ],
      docCount: 1,
      docSummary: '原始资料 1 份',
      patentCount: 1,
      patentSummary: '核心卡位 1 项',
      reviewSummary: '红队评审待补测',
    },
  ],
  reviews: [{
    review_key: 'review-one', topic_key: 'DEMO-CHIP-01', review_title: '前端噪声与版图耦合多席盲审',
    seat_summary: '3 席独立盲审', cleared_status: '已收敛通过', blocked_p0_count: 0,
    key_conclusions: '同意进入流片签核', linked_doc_key: 'DEMO-DOC-MD-01',
  }],
  patents: [{
    patent_key: 'patent-one', topic_key: 'DEMO-CHIP-01', title: '分段式低噪声斩波稳零偏置电路结构',
    status: '交底已锁定', filing_window: '下季度', fto_summary: '已覆盖三种替代拓扑', linked_doc_key: 'DEMO-DOC-MD-01',
  }],
};

const SYNTHETIC_DOCUMENTS = [
  {
    doc_key: 'DEMO-DOC-HTML-01',
    topic_key: 'DEMO-CHIP-01',
    category: '仿真看板',
    title: 'DEMO-CHIP-01 噪声谱交互仿真报告',
    file_name: 'report.html', file_format: 'html',
    version_tag: 'v1.2',
    file_size_bytes: 245760,
    sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    is_inline_html: true,
    summary: '交互式噪声功率谱与蒙特卡洛收敛曲线报告',
  },
  {
    doc_key: 'DEMO-DOC-MD-01',
    topic_key: 'DEMO-CHIP-01',
    category: '设计总书',
    title: 'DEMO-CHIP-01 架构设计总书与签核纪要',
    file_name: 'design.md', file_format: 'md',
    version_tag: 'v2.0',
    file_size_bytes: 42100,
    sha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    is_inline_html: false,
    summary: '包含系统链路预算、盲审意见收敛及签核指标表',
  },
  {
    docKey: 'DEMO-DOC-GDS-01',
    topicKey: 'DEMO-CHIP-01',
    topicTitle: 'DEMO-CHIP-01 低功耗模拟前端预研',
    category: '工程归档',
    title: 'DEMO-CHIP-01 流片版图归档包',
    format: 'gdsii',
    version: 'v1.0',
    sizeBytes: 18432000,
    sha256: 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    sha256Verified: true,
    is_inline_html: false,
    is_binary: true,
    archiveScope: '包含顶层 GDSII 版图、DRC/LVS 签核摘要与封装邦定坐标',
  },
];

const SYNTHETIC_TOPIC_DETAIL = {
  topic: SYNTHETIC_OVERVIEW.topics[0],
  documents: SYNTHETIC_DOCUMENTS,
  reviews: SYNTHETIC_OVERVIEW.reviews,
  patents: SYNTHETIC_OVERVIEW.patents,
};

const SYNTHETIC_MD_CONTENT = `# 第一章 架构概述

本设计总书记录 DEMO-CHIP-01 的核心链路预算与盲审收敛结论。

## 第二章 关键指标表

| 指标 | 实测值 | 目标边界 |
| --- | --- | --- |
| 等效输入噪声 | 1.8 uVrms | <= 2.0 uVrms |
| 静态功耗 | 1.4 mW | <= 1.5 mW |

### 2.1 噪声估算公式

\`\`\`text
Vn_total = sqrt(Vn_amp^2 + Vn_res^2)
\`\`\`
`;

const htmlSource = '<!doctype html><style>p{display:block}</style><p>交互报告</p><script>document.title="demo"</script>';

function createMockApi(allowed: boolean) {
  const calls: Array<{ url: string; params?: Record<string, string> }> = [];
  const request = vi.fn(async (cfg: { url: string; params?: Record<string, string> }): Promise<{ data: unknown }> => {
    calls.push({ url: cfg.url, params: cfg.params });
    if (cfg.url.includes('preResearchAccess')) {
      return { data: { data: { allowed } } };
    }
    if (cfg.url.includes('preResearchOverview')) {
      return { data: { data: SYNTHETIC_OVERVIEW } };
    }
    if (cfg.url.includes('preResearchDocuments')) {
      return { data: { data: { items: SYNTHETIC_DOCUMENTS } } };
    }
    if (cfg.url.includes('preResearchTopicDetail')) {
      return { data: { data: SYNTHETIC_TOPIC_DETAIL } };
    }
    if (cfg.url.includes('preResearchDocumentContent')) {
      const docKey = cfg.params?.docKey;
      if (cfg.params?.mode === 'html') return { data: htmlSource };
      if (cfg.params?.mode === 'download') return { data: new Blob([htmlSource]) };
      const found = SYNTHETIC_DOCUMENTS.find((d) => (d.doc_key ?? d.docKey) === docKey) ?? SYNTHETIC_DOCUMENTS[0]!;
      return {
        data: {
          data: {
            document: found,
            topic: SYNTHETIC_OVERVIEW.topics[0],
            preview_markdown: docKey === 'DEMO-DOC-MD-01' ? SYNTHETIC_MD_CONTENT : null,
          },
        },
      };
    }
    return { data: { data: {} } };
  });
  return {
    client: { request } as unknown as APIClientLike,
    calls,
    request,
  };
}

describe('Pre-Research Routes & Navigation Admission', () => {
  it('replaces the actual registration only for a confirmed owner and discards stale grants', async () => {
    let viewer: RdViewer | null = null;
    let refresh!: () => void;
    let registration: ReturnType<typeof buildRdShellDomain> | undefined;
    const shell: RdShellRegistry = {
      viewerV1: {
        getSnapshot: () => viewer,
        subscribe(fn) { refresh = fn; return () => {}; },
      },
      getSnapshot: () => registration ? [registration] : [],
      register(value) {
        expect(registration).toBeUndefined();
        registration = value as typeof registration;
        return () => { registration = undefined; };
      },
    };
    const plan = () => registration!.menus.find(menu => menu.key === 'plan')!.children;
    function login(viewerKey: string) {
      viewer = { viewerKey, roles: [], permissions: [], signal: new AbortController().signal,
        isCurrent: () => viewer?.viewerKey === viewerKey, bootstrap: { viewerKey, domains: [{ id: 'rd' }] } };
      refresh();
    }
    const { client, request } = createMockApi(true);
    const stop = registerRdShell(shell, client);
    try {
      expect(plan()).toHaveLength(4);
      expect(request).not.toHaveBeenCalled();
      login('owner');
      await waitFor(() => expect(plan()).toHaveLength(5));
      expect(request).toHaveBeenCalledWith({ url: 'plmWorkbench:preResearchAccess', method: 'get' });
      expect(plan()[4]).toEqual({ key: 'plan-pre-research', label: '技术预研', path: '/plm/planning/pre-research' });
      expect(registration!.menus.flatMap(m => m.children).every(item => !('icon' in item))).toBe(true);
      expect(JSON.stringify(buildRdShellDomain())).not.toContain('技术预研');

      let finish!: () => void;
      const pending = new Promise<void>(resolve => { finish = resolve; });
      request.mockImplementationOnce(async () => { await pending; return { data: { data: { allowed: true } } }; });
      login('pending');
      expect(plan()).toHaveLength(4);
      request.mockResolvedValueOnce({ data: { data: { allowed: false } } });
      login('member');
      finish();
      await Promise.all(request.mock.results.map(result => result.value));
      await Promise.resolve();
      expect(plan()).toHaveLength(4);
      expect(JSON.stringify(registration)).not.toContain('pre-research');
      login('owner');
      await waitFor(() => expect(plan()).toHaveLength(5));
      viewer = null;
      refresh();
      expect(plan()).toHaveLength(4);
    } finally {
      stop?.();
    }
  });

  it('parses /plm/planning/pre-research, /rd/planning/pre-research, topic and doc routes without redirecting to /planning', () => {
    expect(legacyRdTarget('/plm/planning/pre-research')).toBeUndefined();
    expect(legacyRdTarget('/plm/planning/pre-research/topics/DEMO-CHIP-01')).toBeUndefined();
    expect(legacyRdTarget('/plm/planning/pre-research/docs/DEMO-DOC-HTML-01')).toBeUndefined();
    expect(legacyRdTarget('/rd/planning/pre-research')).toBe('/plm/planning/pre-research');

    const home = readInitialRoute(undefined, { pathname: '/plm/planning/pre-research', hash: '' });
    expect(home.nav).toBe('plan-pre-research');
    expect(home.preResearchTopicKey).toBeUndefined();
    expect(home.preResearchDocKey).toBeUndefined();

    const topicRoute = readInitialRoute(undefined, {
      pathname: '/plm/planning/pre-research/topics/DEMO-CHIP-01',
      hash: '',
    });
    expect(topicRoute.nav).toBe('plan-pre-research');
    expect(topicRoute.preResearchTopicKey).toBe('DEMO-CHIP-01');

    const docRoute = readInitialRoute(undefined, {
      pathname: '/rd/planning/pre-research/docs/DEMO-DOC-HTML-01',
      hash: '',
    });
    expect(docRoute.nav).toBe('plan-pre-research');
    expect(docRoute.preResearchDocKey).toBe('DEMO-DOC-HTML-01');
  });

  it('hides 技术预研 in Sidebar when preResearchAllowed is false and shows it under 产品规划 when true', () => {
    const onSelectNav = vi.fn();
    const { rerender } = render(
      <AccessControlProvider apiClient={null}>
        <LegacyNavigation
          activeNav="biz-overview"
          collapsed={false}
          preResearchAllowed={false}
          onSelectNav={onSelectNav}
          onBrandHome={vi.fn()}
          onToggleSide={vi.fn()}
        />
      </AccessControlProvider>,
    );

    expect(screen.queryByText('技术预研')).toBeNull();

    rerender(
      <AccessControlProvider apiClient={null}>
        <LegacyNavigation
          activeNav="plan-pre-research"
          collapsed={false}
          preResearchAllowed={true}
          onSelectNav={onSelectNav}
          onBrandHome={vi.fn()}
          onToggleSide={vi.fn()}
        />
      </AccessControlProvider>,
    );

    const navItem = screen.getByRole('button', { name: '技术预研' });
    expect(navItem).toBeTruthy();
    expect(navItem.getAttribute('data-nav')).toBe('plan-pre-research');
    fireEvent.click(navItem);
    expect(onSelectNav).toHaveBeenCalledWith('plan-pre-research');
  });
});

describe('Pre-Research Confidential Workspace & Fullscreen Pages', () => {
  it('maps object metrics, mixed step arrays and camelCase records', async () => {
    const request = vi.fn().mockResolvedValue({ data: { topic: {
      topicKey: 'demo', coreFileCount: 2, trlStage: '5', coreTotalBytes: '1024', htmlCount: 0,
      metricsJson: { 功耗: '1 mW', 噪声: { value: 0, target: '1' } },
      stageStepsJson: [{ label: '测量', status: 'done' }, '复核'],
    } } });
    const detail = await fetchPreResearchTopicDetail('demo', { request });
    expect(detail.topic).toMatchObject({ docCount: 2, trl: 'TRL 5', coreTotalBytes: 1024, htmlCount: 0 });
    expect(detail.metrics).toMatchObject([{ label: '功耗', value: '1 mW' }, { label: '噪声', value: '0', target: '1' }]);
    expect(detail.roadmapSteps).toMatchObject([{ label: '测量', status: 'done' }, { label: '复核' }]);
  });

  it('renders locked empty state with zero confidential data requests when preResearchAccess returns { allowed: false }', async () => {
    const { client, calls } = createMockApi(false);
    render(<PreResearchWorkspace apiClient={client} />);

    await waitFor(() => {
      expect(screen.getByText('仅授权负责人可访问')).toBeTruthy();
    });
    expect(document.querySelector('[data-pr-locked-page="true"]')).toBeTruthy();
    expect(calls.some((c) => c.url.includes('preResearchAccess'))).toBe(true);
    expect(calls.some((c) => c.url.includes('preResearchOverview'))).toBe(false);
    expect(calls.some((c) => c.url.includes('preResearchDocuments'))).toBe(false);
    expect(calls.some((c) => c.url.includes('preResearchTopicDetail'))).toBe(false);
    expect(calls.some((c) => c.url.includes('preResearchDocumentContent'))).toBe(false);
  });

  it('drops the previous preview and its pending response when access is retired', async () => {
    let finish!: (value: { data: string }) => void;
    const pending = new Promise<{ data: string }>(resolve => { finish = resolve; });
    const { client, request } = createMockApi(true);
    request.mockResolvedValueOnce({ data: { data: { document: SYNTHETIC_DOCUMENTS[0],
      topic: SYNTHETIC_OVERVIEW.topics[0], preview_markdown: null } } }).mockImplementationOnce(() => pending);
    const { container, rerender } = render(<PreResearchWorkspace apiClient={client} accessAllowed docKey="DEMO-DOC-HTML-01" />);
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    rerender(<PreResearchWorkspace apiClient={client} accessAllowed={false} />);
    finish({ data: htmlSource });
    await pending;
    expect(screen.getByText('仅授权负责人可访问')).toBeTruthy();
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.textContent).not.toContain('噪声谱');
  });

  it('renders 3 top-level tabs (<= 4, no 大纲号, no native <table>), opens quick drawers, and navigates to fullscreen Topic Detail & Doc Reader pages', async () => {
    const { client, calls } = createMockApi(true);
    const { container } = render(<PreResearchWorkspace apiClient={client} />);

    await waitFor(() => {
      expect(screen.getByText('DEMO-CHIP-01 低功耗模拟前端预研')).toBeTruthy();
    });

    const card = container.querySelector('[data-pr-topic-card="DEMO-CHIP-01"]');
    expect(card?.textContent).toContain('原始资料 3 份 · 18.0 MB · HTML 1 份');
    for (const text of ['TRL 4', '签核中', '1.8 uVrms', '核心卡位 2 项', '3 席盲审已收敛']) {
      expect(card?.textContent).toContain(text);
    }

    // Strictly 3 top-level segmented tabs (<= 4) and all <= 5 chars
    const tabs = container.querySelectorAll('[data-pr-main-tabs="true"] [role="tab"]');
    expect(tabs.length).toBe(3);
    const tabLabels = Array.from(tabs).map((t) => t.textContent?.trim() ?? '');
    expect(tabLabels).toEqual(['预研课题', '资料总库', '评审与专利']);
    expect(tabLabels.every((l) => l.length <= 5)).toBe(true);

    // Zero native <table> and zero 大纲号 column
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(container.textContent).not.toContain('大纲号');

    // Toggle 5-item isolation popover
    fireEvent.click(screen.getByRole('button', { name: /仅授权负责人可见/ }));
    expect(container.querySelector('[data-pr-isolation-popover="true"]')).toBeTruthy();
    expect(container.querySelectorAll('.pr-isolation-item').length).toBe(5);

    // Open 680px Topic Quick Preview Drawer
    const quickTopicBtn = container.querySelector('[data-pr-quick-preview-topic="DEMO-CHIP-01"]') as HTMLButtonElement;
    fireEvent.click(quickTopicBtn);
    expect(container.querySelector('[data-pr-topic-drawer="true"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: /打开独立详情页/ })).toBeTruthy();

    // Navigate from drawer to Fullscreen Topic Detail Page -> defaults to 可行性报告 tab
    fireEvent.click(screen.getByRole('button', { name: /打开独立详情页/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-pr-topic-detail-page="true"]')).toBeTruthy();
    });
    const detailTabs = container.querySelectorAll('[data-pr-topic-tabs="true"] [role="tab"]');
    expect(Array.from(detailTabs).map((t) => t.textContent?.trim())).toEqual(['可行性报告', '进展与盲审', '原始资料']);
    expect(detailTabs[0]?.getAttribute('aria-selected')).toBe('true');
    await waitFor(() => {
      expect(container.querySelector('[data-pr-report-html="true"] iframe')).toBeTruthy();
    });
    const detailIframe = container.querySelector('[data-pr-report-html="true"] iframe')!;
    expect(detailIframe.getAttribute('sandbox')).toBe('allow-scripts');
    expect(detailIframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(detailIframe.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(screen.getByRole('button', { name: /独立全屏/ })).toBeTruthy();

    // Switch to Tab 2 · 进展与盲审
    fireEvent.click(screen.getByRole('tab', { name: '进展与盲审' }));
    expect(await screen.findByText('课题定位与成熟度路线')).toBeTruthy();
    expect(Array.from(container.querySelectorAll('.pr-step-label'), step => step.textContent))
      .toEqual(['链路建模', '仿真边界', '版图寄生复核', '实测签核', '移交归档']);
    expect(container.querySelectorAll('.pr-grid-row.pr-grid-metrics')).toHaveLength(4);
    for (const text of ['极限共模抑制', '98 dB', '>= 95 dB', '余量 3 dB', '3 席独立盲审', '同意进入流片签核', '下季度', '已覆盖三种替代拓扑']) {
      expect(container.textContent).toContain(text);
    }
    expect(screen.getByText('全量关键指标矩阵')).toBeTruthy();
    expect(screen.getByText('多席盲审收敛结论')).toBeTruthy();
    expect(screen.getByText('核心专利卡位与防规避')).toBeTruthy();

    // Switch to Tab 3 · 原始资料
    fireEvent.click(screen.getByRole('tab', { name: '原始资料' }));
    expect(await screen.findByText('课题专属原始资料')).toBeTruthy();
    expect(container.querySelectorAll('table').length).toBe(0);

    // Return to workbench and open Tab 2 · 资料总库
    fireEvent.click(screen.getByRole('button', { name: /返回技术预研/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-pr-workbench="true"]')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('tab', { name: '资料总库' }));
    await waitFor(() => {
      expect(screen.getByText('DEMO-CHIP-01 噪声谱交互仿真报告')).toBeTruthy();
    });
    expect(container.querySelector('[data-pr-doc-tree="true"]')).toBeTruthy();
    expect(container.querySelector('.pr-docs-shell .pr-docs-layout .pr-docs-main')).toBeTruthy();
    expect(container.querySelectorAll('table').length).toBe(0);
    expect(container.textContent).not.toContain('大纲号');

    // Guard against clipping the action column on narrow workspaces (>960px viewport, 960px workspace)
    const injectedCss = document.getElementById('sw-rd-pre-research-styles')?.textContent ?? '';
    expect(injectedCss).toContain('overflow-x: auto;');
    expect(injectedCss).toContain('@container pr-docs-shell (max-width: 1040px)');
    expect(injectedCss).not.toMatch(/\.pr-grid-table\s*\{[^}]*overflow:\s*hidden;/);

    // Open 720px Doc Quick Preview Drawer
    const quickDocBtn = container.querySelector('[data-pr-quick-preview-doc="DEMO-DOC-HTML-01"]') as HTMLButtonElement;
    fireEvent.click(quickDocBtn);
    expect(container.querySelector('[data-pr-doc-drawer="true"]')).toBeTruthy();

    const htmlRequest = {
      url: 'plmWorkbench:preResearchDocumentContent', method: 'get', responseType: 'text',
      params: { docKey: 'DEMO-DOC-HTML-01', mode: 'html' },
    };
    await waitFor(() => expect(container.querySelector('[data-pr-doc-drawer] iframe')?.getAttribute('srcdoc')).toContain('<script>'));
    expect(container.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
    expect(client.request).toHaveBeenCalledWith(expect.objectContaining(htmlRequest));

    // Open Fullscreen HTML Doc Reader Page -> assert sandbox="allow-scripts" and NO allow-same-origin
    const drawerOpenDoc = container.querySelector('[data-pr-drawer-open-doc="true"]') as HTMLButtonElement;
    fireEvent.click(drawerOpenDoc);
    await waitFor(() => {
      expect(container.querySelector('[data-pr-doc-reader-page="true"]')).toBeTruthy();
    });
    await waitFor(() => expect(container.querySelector('[data-pr-doc-reader-page] iframe')).toBeTruthy());
    const iframe = container.querySelector('iframe');
    expect(iframe).toBeTruthy();
    const sandboxAttr = iframe?.getAttribute('sandbox') ?? '';
    expect(sandboxAttr).toContain('allow-scripts');
    expect(sandboxAttr).not.toContain('allow-same-origin');
    expect(iframe?.getAttribute('src')).toBeNull();
    expect(iframe?.getAttribute('srcdoc')).toContain(htmlSource.slice('<!doctype html>'.length));
    expect(iframe?.title).toBe('DEMO-CHIP-01 噪声谱交互仿真报告');
    expect(calls.filter(c => c.params?.mode === 'html')).toHaveLength(3);
    expect(client.request).toHaveBeenLastCalledWith(expect.objectContaining(htmlRequest));
    const createObjectURL = vi.fn(() => 'blob:demo');
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    });
    let link!: HTMLAnchorElement;
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      link = this;
    });
    fireEvent.click(screen.getByRole('button', { name: '下载原件' }));
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(client.request).toHaveBeenLastCalledWith(expect.objectContaining({
      ...htmlRequest, responseType: 'blob', params: { docKey: 'DEMO-DOC-HTML-01', mode: 'download' },
    }));
    expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(link.download).toBe('report.html');
    expect(link.href).toBe('blob:demo');

    // Return to docs and open Markdown Doc Reader Page -> assert TOC and CSS Grid table
    fireEvent.click(screen.getByRole('button', { name: /返回资料总库/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-pr-docs-grid="true"]')).toBeTruthy();
    });
    const openMdBtn = container.querySelector('[data-pr-open-doc-reader="DEMO-DOC-MD-01"]') as HTMLButtonElement;
    fireEvent.click(openMdBtn);
    await waitFor(() => {
      expect(container.querySelector('[data-pr-markdown-toc="true"]')).toBeTruthy();
    });
    expect(container.querySelector('.pr-crumb-current')?.textContent).toBe('DEMO-CHIP-01 架构设计总书与签核纪要');
    expect(container.querySelector('[data-pr-markdown-article]')?.textContent).toContain('第一章 架构概述');
    expect(container.querySelector('[data-pr-markdown-article]')?.textContent).toContain('核心链路预算与盲审收敛结论');
    expect(screen.getByText('章节目录')).toBeTruthy();
    expect(container.querySelectorAll('[data-toc-target]').length).toBe(3);
    expect(container.querySelector('[data-pr-markdown-article="true"]')?.textContent).toContain('Vn_total');
    expect(container.querySelectorAll('table').length).toBe(0);

    // Return to docs and open Binary GDSII Doc Reader Page -> assert integrity card & no iframe
    fireEvent.click(screen.getByRole('button', { name: /返回资料总库/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-pr-docs-grid="true"]')).toBeTruthy();
    });
    const openGdsBtn = container.querySelector('[data-pr-open-doc-reader="DEMO-DOC-GDS-01"]') as HTMLButtonElement;
    fireEvent.click(openGdsBtn);
    await waitFor(() => {
      expect(container.querySelector('[data-pr-binary-archive-card="true"]')).toBeTruthy();
    });
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.getByText(/cccccccccccccccc/)).toBeTruthy();
    expect(calls.some((c) => c.params?.docKey === 'DEMO-DOC-GDS-01' && c.params?.mode === 'html')).toBe(false);
  });
});

describe('Pre-Research Markdown Parser Regression', () => {
  it('normalizes CR, CRLF, and LF line endings without hanging on "# Title\\rBody line\\r\\nSecond"', () => {
    const parsed = parseMarkdownDocument('# Title\rBody line\r\nSecond');
    expect(parsed.headings).toEqual([
      { id: 'pr-sec-1-title', level: 1, text: 'Title' },
    ]);
    expect(parsed.blocks).toEqual([
      { type: 'heading', level: 1, id: 'pr-sec-1-title', text: 'Title' },
      { type: 'paragraph', text: 'Body line Second' },
    ]);
  });

  it('always advances cursor on unusual prefix combinations without infinite loop or empty paragraphs', () => {
    const weirdInputs = [
      '# Title\u2028Body',
      '## Sub\u2029Next\n### \u2028End',
      '#### Level4 heading\n#   \n-   \n1.   \n>\nFinal paragraph',
    ];

    for (const input of weirdInputs) {
      const parsed = parseMarkdownDocument(input);
      expect(parsed.blocks.length).toBeGreaterThan(0);
      expect(parsed.blocks.every((b) => b.type !== 'paragraph' || b.text.trim().length > 0)).toBe(true);
    }

    const withLineSep = parseMarkdownDocument('# Title\u2028Body\nAfter');
    expect(withLineSep.blocks).toEqual([
      { type: 'paragraph', text: '# Title\u2028Body' },
      { type: 'paragraph', text: 'After' },
    ]);
  });

  it('renders inline **bold**, `code`, and pipe tables as pure React nodes without raw markdown syntax', () => {
    const md = `# **关键结论**与 \`SNR\` 指标

本方案采用 **低噪声架构** 并通过 \`demo_cfg\` 参数完成验证。

| 指标 | **目标** | 参数键 |
| --- | --- | --- |
| 噪声 | **<= 2.0 uV** | \`vn_in\` |
`;
    const { container } = render(<PreResearchMarkdown content={md} showToc={false} />);
    expect(container.querySelectorAll('strong').length).toBeGreaterThanOrEqual(4);
    expect(container.querySelectorAll('code.pr-md-inline-code').length).toBe(3);
    expect(container.textContent).not.toContain('**');
    expect(container.textContent).not.toContain('`');
    expect(container.querySelectorAll('.pr-md-table-row').length).toBe(2);
  });
});

describe('Issue #527 Pre-Research Topic Detail, Roadmap Normalization & Category Mapping', () => {
  it('normalizes both {step:"中文名", status:"in_progress", detail} and {step:1, label, status:"current", note} without placeholder labels', () => {
    const steps = normalizeRoadmapSteps([
      { step: '机理建模', status: 'done', detail: '模型已收敛' },
      { step: '核心仿真', status: 'in_progress', detail: '边界扫描中' },
      { step: 3, label: '工程样机', status: 'current', note: '试制排期中' },
      { step: 4, label: '实测签核', status: 'pending', note: '待样机回传' },
    ]);
    expect(steps).toEqual([
      { step: 1, label: '机理建模', status: 'done', note: '模型已收敛' },
      { step: 2, label: '核心仿真', status: 'current', note: '边界扫描中' },
      { step: 3, label: '工程样机', status: 'current', note: '试制排期中' },
      { step: 4, label: '实测签核', status: 'pending', note: '待样机回传' },
    ]);
  });

  it('maps English categories to Chinese labels, preserves Chinese labels, and pins 可行性研究报告 & 交互总书 first', async () => {
    expect(mapPreResearchCategoryLabel('design_doc')).toBe('核心设计书');
    expect(mapPreResearchCategoryLabel('html_explainer')).toBe('交互总书');
    expect(mapPreResearchCategoryLabel('patent_fto')).toBe('专利FTO');
    expect(mapPreResearchCategoryLabel('blind_review')).toBe('盲审裁决');
    expect(mapPreResearchCategoryLabel('sim_signoff')).toBe('仿真签核');
    expect(mapPreResearchCategoryLabel('engineering_pack')).toBe('工程包');
    expect(mapPreResearchCategoryLabel('manifest')).toBe('归档清单');
    expect(mapPreResearchCategoryLabel('可行性研究报告')).toBe('可行性研究报告');
    expect(mapPreResearchCategoryLabel('单品构想书')).toBe('单品构想书');

    const multiReportClient = {
      request: vi.fn(async (cfg: { url: string; params?: Record<string, string> }) => {
        if (cfg.url.includes('preResearchTopicDetail')) {
          return {
            data: {
              data: {
                topic: { topic_key: 'demo-topic-1', title: 'demo-topic-1 合成预研课题', domain: 'system', trl_stage: 'TRL 4' },
                roadmapSteps: [{ step: '方案论证', status: 'in_progress', detail: '正在评审' }],
                documents: [
                  { doc_key: 'doc-design', topic_key: 'demo-topic-1', category: 'design_doc', title: '核心架构书', format: 'md', is_inline_html: false },
                  { doc_key: 'doc-explainer', topic_key: 'demo-topic-1', category: 'html_explainer', title: '交互总书报告', format: 'html', is_inline_html: true },
                  { doc_key: 'doc-feasibility', topic_key: 'demo-topic-1', category: '可行性研究报告', title: '完整可行性报告', format: 'html', is_inline_html: true },
                  { doc_key: 'doc-concept', topic_key: 'demo-topic-1', category: '单品构想书', title: '单品构想说明', format: 'md', is_inline_html: false },
                ],
                reviews: [],
                patents: [],
              },
            },
          };
        }
        if (cfg.url.includes('preResearchDocumentContent')) {
          if (cfg.params?.mode === 'html') return { data: '<!doctype html><p>合成报告内容</p>' };
          return { data: { data: { document: { doc_key: cfg.params?.docKey, title: '单品构想说明', format: 'md' }, preview_markdown: '# **构想摘要**\n含 `param_a` 说明' } } };
        }
        return { data: { data: {} } };
      }),
    } as unknown as APIClientLike;

    const { container } = render(
      <PreResearchTopicDetailPage
        topicKey="demo-topic-1"
        apiClient={multiReportClient}
        onBack={vi.fn()}
        onOpenDoc={vi.fn()}
      />,
    );

    const selector = await screen.findByRole('combobox', { name: '切换主报告' });
    expect(selector.getAttribute('data-value')).toBe('doc-feasibility');
    expect(container.querySelector('[data-pr-report-selector="true"]')).toBeTruthy();
    expect(container.querySelectorAll('select').length).toBe(0);
    const reportOptions = await inspectOptions(selector);
    expect(reportOptions.map((o) => o.value)).toEqual(['doc-feasibility', 'doc-explainer', 'doc-concept']);

    // Switch to MD concept report and verify inline Markdown rendering
    await chooseOption(selector, 'doc-concept');
    await waitFor(() => {
      expect(container.querySelector('[data-pr-report-md="true"] strong')?.textContent).toBe('构想摘要');
    });
    expect(container.querySelector('[data-pr-report-md="true"] code.pr-md-inline-code')?.textContent).toBe('param_a');

    // Switch to 原始资料 and verify Chinese categories & pinned ordering
    fireEvent.click(screen.getByRole('tab', { name: '原始资料' }));
    const rows = container.querySelectorAll('.pr-grid-row.pr-grid-docs');
    expect(rows.length).toBe(4);
    expect(rows[0]?.textContent).toContain('可行性研究报告');
    expect(rows[1]?.textContent).toContain('交互总书');
    expect(rows[2]?.textContent).toContain('单品构想书');
    expect(rows[3]?.textContent).toContain('核心设计书');
  });
});

describe('FE-P1-6/7 Pre-Research DetailDrawer Accessibility & Theme Token Hygiene', () => {
  it('supports Escape dismissal, initial focus inside DetailDrawer, and focus restoration to trigger for both TopicQuickDrawer and DocQuickDrawer', async () => {
    const { client } = createMockApi(true);
    const { container } = render(<PreResearchWorkspace apiClient={client} />);

    await waitFor(() => {
      expect(screen.getByText('DEMO-CHIP-01 低功耗模拟前端预研')).toBeTruthy();
    });

    // 1. TopicQuickDrawer keyboard lifecycle (focus trigger -> open -> focus inside dialog -> Esc -> focus restored)
    const topicTrigger = container.querySelector('[data-pr-quick-preview-topic="DEMO-CHIP-01"]') as HTMLButtonElement;
    expect(topicTrigger.getAttribute('aria-haspopup')).toBe('dialog');
    topicTrigger.focus();
    expect(document.activeElement).toBe(topicTrigger);
    fireEvent.click(topicTrigger);

    const topicDialog = await waitFor(() => {
      const dialog = container.querySelector('[data-slot="detail-drawer"][role="dialog"]') as HTMLElement | null;
      expect(dialog).toBeTruthy();
      expect(container.querySelector('[data-pr-topic-drawer="true"]')).toBeTruthy();
      return dialog!;
    });

    await waitFor(() => {
      expect(topicDialog.contains(document.activeElement)).toBe(true);
    });

    fireEvent.keyDown(document.activeElement ?? topicDialog, { key: 'Escape', code: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-pr-topic-drawer="true"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(topicTrigger);
    });

    // 2. DocQuickDrawer keyboard lifecycle
    fireEvent.click(screen.getByRole('tab', { name: '资料总库' }));
    await waitFor(() => {
      expect(screen.getByText('DEMO-CHIP-01 噪声谱交互仿真报告')).toBeTruthy();
    });

    const docTrigger = container.querySelector('[data-pr-quick-preview-doc="DEMO-DOC-HTML-01"]') as HTMLButtonElement;
    expect(docTrigger.getAttribute('aria-haspopup')).toBe('dialog');
    docTrigger.focus();
    expect(document.activeElement).toBe(docTrigger);
    fireEvent.click(docTrigger);

    const docDialog = await waitFor(() => {
      const dialog = container.querySelector('[data-slot="detail-drawer"][role="dialog"]') as HTMLElement | null;
      expect(dialog).toBeTruthy();
      expect(container.querySelector('[data-pr-doc-drawer="true"]')).toBeTruthy();
      return dialog!;
    });

    await waitFor(() => {
      expect(docDialog.contains(document.activeElement)).toBe(true);
    });

    fireEvent.keyDown(document.activeElement ?? docDialog, { key: 'Escape', code: 'Escape' });
    await waitFor(() => {
      expect(container.querySelector('[data-pr-doc-drawer="true"]')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(docTrigger);
    });
  });

  it('contains zero hardcoded hex colors and zero legacy --cs-* tokens in preResearch.theme.ts', () => {
    expect(PRE_RESEARCH_CSS).not.toMatch(/#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/i);
    expect(PRE_RESEARCH_CSS).not.toMatch(/--cs-[a-zA-Z0-9_-]*/);
    expect(PRE_RESEARCH_CSS).toContain('var(--background)');
    expect(PRE_RESEARCH_CSS).toContain('var(--card)');
    expect(PRE_RESEARCH_CSS).toContain('var(--foreground)');
    expect(PRE_RESEARCH_CSS).toContain('var(--border)');
    expect(PRE_RESEARCH_CSS).toContain('var(--primary)');
    expect(PRE_RESEARCH_CSS).toContain('var(--muted)');
    expect(PRE_RESEARCH_CSS).toContain('var(--muted-foreground)');
  });
});
