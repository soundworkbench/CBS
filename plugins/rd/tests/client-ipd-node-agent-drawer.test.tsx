// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EditableNodeDrawer } from '../src/client/ipd/EditableNodeDrawer.js';
import { SafeMarkdownPreview } from '../src/client/ipd/SafeMarkdownPreview.js';
import { ProjectDetailNodeSheet } from '../src/client/components/ProjectDetailNodeSheet.js';
import { devNodes, nativeProject } from './fixtures/projectDetail.js';
import type {
  IpdNodeAgentDrawerResponse,
  IpdWorkflowNodeDetail,
} from '../src/client/ipd/ipdClientTypes.js';

vi.mock('../src/client/collab-ops/index', () => ({
  EntityCommentThread: () => null,
}));

afterEach(() => {
  cleanup();
});

function makeNode(): IpdWorkflowNodeDetail {
  return {
    projectWorkItemId: 'PRJ-898',
    projectName: '声学传感器二代',
    nodeKey: 'tr1_review',
    code: 'TR1',
    name: 'TR1 技术方案评审',
    stageKey: 'concept',
    stageLabel: '概念',
    laneKey: 'eng',
    laneLabel: '工程',
    nodeType: 'activity',
    status: 'in_progress',
    source: 'native',
    ownerRole: '研发工程师',
    isTailoredOut: false,
    plannedStart: '2026-12-01',
    plannedEnd: '2026-12-20',
    actualStart: null,
    actualEnd: null,
    progressDone: 1,
    progressTotal: 2,
    lockVersion: 3,
    deliverables: [
      {
        id: 101,
        projectWorkItemId: 'PRJ-898',
        nodeKey: 'tr1_review',
        deliverableName: '总体设计说明书',
        artifactKind: 'document',
        artifactRefId: 'draft:总体设计说明书',
        isRequired: true,
        lastVerifiedStatus: 'pending',
        lastVerifiedAt: null,
        boundByUserId: null,
        boundByRole: '研发工程师',
      },
    ],
    criteria: [],
    comments: [],
    auditLogs: [],
  };
}

function makeAgentDrawerResponse(): IpdNodeAgentDrawerResponse {
  return {
    projectId: 'PRJ-898',
    nodeKey: 'tr1_review',
    nodeReadonly: false,
    deliverables: [
      {
        id: 101,
        projectId: 'PRJ-898',
        nodeKey: 'tr1_review',
        deliverableName: '总体设计说明书',
        artifactKind: 'document',
        artifactRefId: 'draft:总体设计说明书',
        isRequired: true,
        status: 'draft',
        contentMarkdown: '# 架构目标\n\n- 支持低功耗模式',
        artifactUrl: null,
        aiDraftMeta: { model: 'assistant' },
        lockVersion: 2,
        lastVerifiedStatus: 'pending',
        attachments: [],
        updatedAt: '2026-12-10T08:00:00Z',
      },
      {
        id: 102,
        projectId: 'PRJ-898',
        nodeKey: 'tr1_review',
        deliverableName: 'EMC 预评估报告',
        artifactKind: 'document',
        artifactRefId: 'draft:EMC 预评估报告',
        isRequired: true,
        status: 'submitted',
        contentMarkdown: null,
        artifactUrl: null,
        aiDraftMeta: null,
        lockVersion: 1,
        lastVerifiedStatus: 'pending',
        attachments: [{ id: 'att-102', filename: 'emc-report.pdf' }],
        updatedAt: '2026-12-11T08:00:00Z',
      },
    ],
    latestReviewFinding: {
      id: 501,
      projectId: 'PRJ-898',
      nodeKey: 'tr1_review',
      runId: 'run-20261215-01',
      verdictSuggestion: 'veto_blocked',
      summaryMarkdown: '## 总体简报\n存在 **1 项否决级** 风险待闭环。',
      findings: [
        {
          id: 'f-1',
          severity: 'S0',
          domain: '热设计',
          title: '功放芯片结温超标',
          quantitative_evidence: '满载 60min 实测 118C > 105C 限值',
          remediation: '增加铜箔面积并补测热成像',
        },
      ],
      createdBy: 'redteam-agent',
      createdAt: '2026-12-15T09:30:00Z',
    },
  };
}

describe('SafeMarkdownPreview', () => {
  it('renders headings, lists, inline bold/code/https links and blocks javascript: URLs safely', () => {
    render(
      <SafeMarkdownPreview
        content={[
          '## 标题',
          '- 包含 **粗体** 与 `code`',
          '- 合法链接 [查看](https://example.com/ok)',
          '- 危险链接 [点击](javascript:alert(1))',
        ].join('\n')}
      />,
    );

    expect(screen.getByText('标题')).toBeTruthy();
    expect(screen.getByText('粗体').tagName).toBe('STRONG');
    expect(screen.getByText('code').tagName).toBe('CODE');

    const safeLink = screen.getByRole('link', { name: '查看' });
    expect(safeLink.getAttribute('href')).toBe('https://example.com/ok');
    expect(safeLink.getAttribute('target')).toBe('_blank');

    expect(screen.queryByRole('link', { name: '点击' })).toBeNull();
    expect(screen.getByText(/危险链接 点击/)).toBeTruthy();
  });

  it('handles Unicode line/paragraph separators and CR without infinite loop', () => {
    const { rerender } = render(<SafeMarkdownPreview content={'# 标题\u2028正文\u2029第二段'} />);

    expect(screen.getByText('标题')).toBeTruthy();
    expect(screen.getByText('正文 第二段')).toBeTruthy();

    rerender(<SafeMarkdownPreview content={'# 标题\u2028正文\u2029## 次标题\r段落'} />);
    expect(screen.getByText('标题')).toBeTruthy();
    expect(screen.getByText('正文')).toBeTruthy();
    expect(screen.getByText('次标题')).toBeTruthy();
    expect(screen.getByText('段落')).toBeTruthy();
  });

  it('renders Markdown pipe tables safely as native table elements and preserves Unicode separator handling', () => {
    const md = [
      '前置说明\u2028',
      '| 指标项 | 目标值 | 链接 |',
      '| :--- | ---: | :---: |',
      '| **结温** | `105C` | [参考](https://example.com/spec) |',
      '| 风险 | 未闭环 | [拦截](javascript:alert(1)) |',
      '\u2029后置段落',
    ].join('\n');

    const { container } = render(<SafeMarkdownPreview content={md} />);
    const table = container.querySelector('table');
    expect(table).toBeTruthy();
    expect(container.querySelectorAll('thead th')).toHaveLength(3);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(screen.getByText('指标项').tagName).toBe('TH');
    expect(screen.getByText('结温').tagName).toBe('STRONG');
    expect(screen.getByText('105C').tagName).toBe('CODE');
    expect(screen.getByRole('link', { name: '参考' }).getAttribute('href')).toBe('https://example.com/spec');
    expect(screen.queryByRole('link', { name: '拦截' })).toBeNull();
    expect(screen.getByText('前置说明')).toBeTruthy();
    expect(screen.getByText('后置段落')).toBeTruthy();
  });
});

describe('EditableNodeDrawer native deliverables (A/B/C removed)', () => {
  it('omits AI draft/review buttons, duplicate markdown editor and red-team card while preserving native upload/submit/verify/download', async () => {
    const loadAgentDrawer = vi.fn().mockResolvedValue(makeAgentDrawerResponse());
    const saveDeliverableContent = vi.fn().mockImplementation(async (input) => ({
      deliverable: {
        ...makeAgentDrawerResponse().deliverables[0],
        status: input.status ?? 'submitted',
        lockVersion: 3,
      },
      eventEmitted: input.status === 'submitted',
    }));

    const createObjectUrl = vi.fn(() => 'blob:legacy-md');
    const revokeObjectUrl = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });

    render(
      <EditableNodeDrawer
        open
        embedded
        node={makeNode()}
        onClose={() => {}}
        api={{ loadAgentDrawer, saveDeliverableContent }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('节点交付件（2）')).toBeTruthy();
      expect(screen.getByText('emc-report.pdf')).toBeTruthy();
      expect(screen.getByRole('button', { name: '下载 emc-report.pdf' })).toBeTruthy();
    });

    // A / B / C redundant sections are completely absent
    expect(screen.queryByTestId('node-agent-sections')).toBeNull();
    expect(screen.queryByTestId('node-deliverable-docs-section')).toBeNull();
    expect(screen.queryByTestId('btn-request-ai-draft')).toBeNull();
    expect(screen.queryByTestId('btn-request-ai-review')).toBeNull();
    expect(screen.queryByText('请求 AI 预填初稿')).toBeNull();
    expect(screen.queryByText('请求 AI 评审')).toBeNull();
    expect(screen.queryByTestId('node-redteam-findings-section')).toBeNull();
    expect(screen.queryByText('AI 红队质询单')).toBeNull();
    expect(screen.queryByText('转建问题单')).toBeNull();
    expect(screen.queryByText('交付件正文与提审')).toBeNull();
    expect(screen.queryByText('编辑正文')).toBeNull();

    // Legacy content_markdown record offers local .md export
    const exportBtn = screen.getByTestId('native-deliverable-export-md-101');
    expect(exportBtn.textContent).toContain('下载 总体设计说明书.md');
    fireEvent.click(exportBtn);
    expect(createObjectUrl).toHaveBeenCalledTimes(1);

    // Native submit button triggers status='submitted'
    const submitBtns = screen.getAllByRole('button', { name: '提审' });
    fireEvent.click(submitBtns[0]);
    await waitFor(() => {
      expect(saveDeliverableContent).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'PRJ-898',
          nodeKey: 'tr1_review',
          deliverableId: 101,
          status: 'submitted',
          expectedLockVersion: 2,
        }),
      );
    });

    vi.unstubAllGlobals();
  });

  it('clears stale deliverable state when switching project or node and the new load fails', async () => {
    const loadAgentDrawer = vi.fn().mockImplementation(async ({ projectId }) => {
      if (projectId === 'PRJ-898') return makeAgentDrawerResponse();
      throw new Error('项目 B 节点读取失败');
    });

    const nodeA = makeNode();
    const { rerender } = render(
      <EditableNodeDrawer
        open
        embedded
        node={nodeA}
        onClose={() => {}}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('emc-report.pdf')).toBeTruthy();
    });

    const nodeB: IpdWorkflowNodeDetail = {
      ...nodeA,
      projectWorkItemId: 'PRJ-999',
      projectName: '声学传感器三代',
      deliverables: [],
    };
    rerender(
      <EditableNodeDrawer
        open
        embedded
        node={nodeB}
        onClose={() => {}}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('native-deliverable-error').textContent).toContain('项目 B 节点读取失败');
    });
    expect(screen.queryByText('emc-report.pdf')).toBeNull();
  });
});

describe('ProjectDetailNodeSheet single native deliverable block (A/B/C removed)', () => {
  it('renders single native deliverables block without AI buttons, markdown editor or red-team card', async () => {
    const project = { ...nativeProject, id: 'PRJ-898', source: 'native' as const };
    const node = { ...devNodes[0], k: 'tr1_review', n: 'TR1 技术方案评审' };
    const nodeDetail = makeNode();
    const loadAgentDrawer = vi.fn().mockResolvedValue(makeAgentDrawerResponse());
    const saveDeliverableContent = vi.fn().mockImplementation(async (input) => ({
      deliverable: {
        ...makeAgentDrawerResponse().deliverables[0],
        status: input.status ?? 'submitted',
        lockVersion: 3,
      },
      eventEmitted: input.status === 'submitted',
    }));
    const onUpdated = vi.fn();

    render(
      <ProjectDetailNodeSheet
        open
        project={project}
        node={node}
        nodeDetail={nodeDetail}
        isReadOnly={false}
        canEditNode
        onClose={vi.fn()}
        onUpdated={onUpdated}
        agentApi={{ loadAgentDrawer, saveDeliverableContent }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('native-node-deliverables-section')).toBeTruthy();
      expect(screen.getByText('节点交付件（2）')).toBeTruthy();
      expect(screen.getByText('emc-report.pdf')).toBeTruthy();
    });

    // Zero redundant A/B/C UI
    expect(screen.queryByTestId('node-agent-sections')).toBeNull();
    expect(screen.queryByTestId('btn-request-ai-draft')).toBeNull();
    expect(screen.queryByTestId('btn-request-ai-review')).toBeNull();
    expect(screen.queryByTestId('node-redteam-findings-section')).toBeNull();
    expect(screen.queryByText('交付件正文与提审')).toBeNull();
    expect(screen.queryByText('AI 红队质询单')).toBeNull();

    // Multi-format upload sends status='submitted' and calls onUpdated
    const uploadInput = screen.getByLabelText('总体设计说明书 上传文件');
    fireEvent.change(uploadInput, { target: { files: [new File(['col1,col2'], 'metrics.csv')] } });

    await waitFor(() => {
      expect(saveDeliverableContent).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'PRJ-898',
          nodeKey: 'tr1_review',
          deliverableId: 101,
          status: 'submitted',
          expectedLockVersion: 2,
          file: { filename: 'metrics.csv', contentBase64: 'Y29sMSxjb2wy' },
        }),
      );
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });
  });
});
