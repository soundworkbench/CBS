// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { APIClientLike } from '@nocobase/client';
import { PreResearchWorkspace } from '../src/client/pre-research/PreResearchWorkspace';
import { parseMarkdownDocument } from '../src/client/pre-research/PreResearchMarkdown';
import { LegacyNavigation } from '../src/client/components/Sidebar';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { legacyRdTarget, readInitialRoute } from '../src/client/components/workbenchRoutes';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SYNTHETIC_OVERVIEW = {
  topics: [
    {
      topicKey: 'DEMO-CHIP-01',
      title: 'DEMO-CHIP-01 低功耗模拟前端预研',
      domain: 'chip',
      domainLabel: '自研芯片',
      trl: 'TRL 4',
      stage: '流片前签核',
      statusLabel: '推进中',
      positioning: '面向下一代工业便携传感终端的超低噪声集成模拟前端架构验证。',
      coreMetrics: [
        { label: '等效输入噪声', value: '1.8 uVrms', status: 'measured' },
        { label: '静态功耗', value: '1.4 mW', status: 'signoff' },
        { label: '动态范围', value: '112 dB', status: 'measured' },
      ],
      docCount: 3,
      docSummary: '原始资料 3 份',
      patentCount: 2,
      patentSummary: '核心卡位 2 项',
      reviewSummary: '3 席盲审已收敛',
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
  reviews: [
    {
      id: 'REV-01',
      topicKey: 'DEMO-CHIP-01',
      topicTitle: 'DEMO-CHIP-01 低功耗模拟前端预研',
      title: '前端噪声与版图耦合多席盲审',
      panelLabel: '3 席独立盲审 · 2026-11-10',
      verdict: '已收敛通过',
      summary: '三席独立复算噪声底与电源抑制比一致，同意进入流片签核。',
      docKey: 'DEMO-DOC-MD-01',
    },
  ],
  patents: [
    {
      id: 'PAT-01',
      topicKey: 'DEMO-CHIP-01',
      topicTitle: 'DEMO-CHIP-01 低功耗模拟前端预研',
      code: 'DEMO-PAT-001',
      title: '分段式低噪声斩波稳零偏置电路结构',
      status: '交底已锁定',
      claimFocus: '双环路动态失调消除与低寄生切换时序',
      avoidanceNote: '已覆盖三种常见替代拓扑并建立防规避边界',
      docKey: 'DEMO-DOC-MD-01',
    },
  ],
};

const SYNTHETIC_DOCUMENTS = [
  {
    docKey: 'DEMO-DOC-HTML-01',
    topicKey: 'DEMO-CHIP-01',
    topicTitle: 'DEMO-CHIP-01 低功耗模拟前端预研',
    category: '仿真看板',
    title: 'DEMO-CHIP-01 噪声谱交互仿真报告',
    format: 'html',
    version: 'v1.2',
    sizeBytes: 245760,
    sha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    sha256Verified: true,
    is_inline_html: true,
    is_binary: false,
    summary: '交互式噪声功率谱与蒙特卡洛收敛曲线报告',
  },
  {
    docKey: 'DEMO-DOC-MD-01',
    topicKey: 'DEMO-CHIP-01',
    topicTitle: 'DEMO-CHIP-01 低功耗模拟前端预研',
    category: '设计总书',
    title: 'DEMO-CHIP-01 架构设计总书与签核纪要',
    format: 'md',
    version: 'v2.0',
    sizeBytes: 42100,
    sha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    sha256Verified: true,
    is_inline_html: false,
    is_binary: false,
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
  roadmapSteps: [
    { step: 1, label: '机理验证', status: 'done', note: '完成链路噪声模型' },
    { step: 2, label: '仿真边界', status: 'done', note: '蒙特卡洛 3-sigma 收敛' },
    { step: 3, label: '流片前签核', status: 'current', note: '版图寄生提取复核中' },
    { step: 4, label: '实测签核', status: 'pending', note: '待工程样片回片' },
    { step: 5, label: '货架移交', status: 'pending', note: '满足 TRL 6 后转货架' },
  ],
  metrics: [
    { label: '等效输入噪声', value: '1.8 uVrms', target: '<= 2.0 uVrms', status: 'measured', note: '全温区实测均值' },
    { label: '静态功耗', value: '1.4 mW', target: '<= 1.5 mW', status: 'signoff', note: '签核版图后仿确认' },
    { label: '极限共模抑制', value: '98 dB', target: '>= 95 dB', status: 'concept', note: '概念边界余量 3 dB' },
  ],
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

function createMockApi(allowed: boolean) {
  const calls: Array<{ url: string; params?: Record<string, string> }> = [];
  const request = vi.fn(async (cfg: { url: string; params?: Record<string, string> }) => {
    calls.push({ url: cfg.url, params: cfg.params });
    if (cfg.url.includes('preResearchAccess')) {
      return { data: { data: { allowed } } };
    }
    if (cfg.url.includes('preResearchOverview')) {
      return { data: { data: SYNTHETIC_OVERVIEW } };
    }
    if (cfg.url.includes('preResearchDocuments')) {
      return { data: { data: { documents: SYNTHETIC_DOCUMENTS } } };
    }
    if (cfg.url.includes('preResearchTopicDetail')) {
      return { data: { data: SYNTHETIC_TOPIC_DETAIL } };
    }
    if (cfg.url.includes('preResearchDocumentContent')) {
      const docKey = cfg.params?.docKey;
      const found = SYNTHETIC_DOCUMENTS.find((d) => d.docKey === docKey) ?? SYNTHETIC_DOCUMENTS[0]!;
      return {
        data: {
          data: {
            ...found,
            ...(docKey === 'DEMO-DOC-MD-01' ? { content: SYNTHETIC_MD_CONTENT } : {}),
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

  it('renders 3 top-level tabs (<= 4, no 大纲号, no native <table>), opens quick drawers, and navigates to fullscreen Topic Detail & Doc Reader pages', async () => {
    const { client, calls } = createMockApi(true);
    const { container } = render(<PreResearchWorkspace apiClient={client} />);

    await waitFor(() => {
      expect(screen.getByText('DEMO-CHIP-01 低功耗模拟前端预研')).toBeTruthy();
    });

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

    // Navigate from drawer to Fullscreen Topic Detail Page
    fireEvent.click(screen.getByRole('button', { name: /打开独立详情页/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-pr-topic-detail-page="true"]')).toBeTruthy();
    });
    expect(screen.getByText('课题定位与成熟度路线')).toBeTruthy();
    expect(screen.getByText('全量关键指标矩阵')).toBeTruthy();
    expect(screen.getByText('课题专属原始资料')).toBeTruthy();
    expect(screen.getByText('多席盲审收敛结论')).toBeTruthy();
    expect(screen.getByText('核心专利卡位与防规避')).toBeTruthy();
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

    // Open Fullscreen HTML Doc Reader Page -> assert sandbox="allow-scripts" and NO allow-same-origin
    const drawerOpenDoc = container.querySelector('[data-pr-drawer-open-doc="true"]') as HTMLButtonElement;
    fireEvent.click(drawerOpenDoc);
    await waitFor(() => {
      expect(container.querySelector('[data-pr-doc-reader-page="true"]')).toBeTruthy();
    });
    const iframe = container.querySelector('iframe');
    expect(iframe).toBeTruthy();
    const sandboxAttr = iframe?.getAttribute('sandbox') ?? '';
    expect(sandboxAttr).toContain('allow-scripts');
    expect(sandboxAttr).not.toContain('allow-same-origin');
    expect(iframe?.getAttribute('src')).toBe(
      '/api/rdWorkbench:preResearchDocumentContent?docKey=DEMO-DOC-HTML-01&mode=html',
    );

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
});
