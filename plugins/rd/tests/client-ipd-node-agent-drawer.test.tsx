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
    deliverables: [],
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
        contentMarkdown: '# 架构目标\n\n- 支持 **低功耗** 模式\n- 参考 [设计文档](https://example.com/arch)',
        artifactUrl: 'https://example.com/spec-101',
        aiDraftMeta: { model: 'assistant' },
        lockVersion: 2,
        lastVerifiedStatus: 'pending',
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
        contentMarkdown: '已提交预评估结论',
        artifactUrl: null,
        aiDraftMeta: null,
        lockVersion: 1,
        lastVerifiedStatus: 'pending',
        updatedAt: '2026-12-11T08:00:00Z',
      },
      {
        id: 103,
        projectId: 'PRJ-898',
        nodeKey: 'tr1_review',
        deliverableName: '器件选型表',
        artifactKind: 'document',
        artifactRefId: 'draft:器件选型表',
        isRequired: true,
        status: 'verified',
        contentMarkdown: '已确认主备料',
        artifactUrl: null,
        aiDraftMeta: null,
        lockVersion: 4,
        lastVerifiedStatus: 'pass',
        updatedAt: '2026-12-12T08:00:00Z',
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

describe('EditableNodeDrawer + NodeAgentSections', () => {
  it('renders deliverable status capsules, safe markdown, artifact links, red-team findings, edit/save, convert-to-issue, and event triggers', async () => {
    const loadAgentDrawer = vi.fn().mockResolvedValue(makeAgentDrawerResponse());
    const saveDeliverableContent = vi.fn().mockImplementation(async (input) => ({
      deliverable: {
        ...makeAgentDrawerResponse().deliverables[0],
        contentMarkdown: input.contentMarkdown,
        status: input.status ?? 'draft',
        lockVersion: 3,
      },
      eventEmitted: input.status === 'submitted',
    }));
    const triggerAgentEvent = vi.fn().mockImplementation(async (input) => ({
      ok: true as const,
      projectId: input.projectId,
      nodeKey: input.nodeKey,
      eventType: input.eventType,
      createdAt: '2026-12-16T00:00:00Z',
    }));
    const onConvertFindingToIssue = vi.fn();
    const onNodeUpdated = vi.fn();

    render(
      <EditableNodeDrawer
        open
        embedded
        node={makeNode()}
        onClose={() => {}}
        onNodeUpdated={onNodeUpdated}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{
          loadAgentDrawer,
          saveDeliverableContent,
          triggerAgentEvent,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('agent-deliverable-status-101').textContent).toBe('AI 预填草稿');
    });

    // Status capsules: AI 预填草稿 / 已提审 / 已确认
    expect(screen.getByTestId('agent-deliverable-status-102').textContent).toBe('已提审');
    expect(screen.getByTestId('agent-deliverable-status-103').textContent).toBe('已确认');

    // Artifact URL opens in new tab
    const artifactLink = screen.getByTestId('agent-deliverable-url-101');
    expect(artifactLink.getAttribute('href')).toBe('https://example.com/spec-101');
    expect(artifactLink.getAttribute('target')).toBe('_blank');

    // Red-team verdict lamp & challenge item
    expect(screen.getByTestId('redteam-verdict-lamp').textContent).toBe('命中否决');
    expect(screen.getByTestId('redteam-finding-item-0').textContent).toContain('功放芯片结温超标');
    expect(screen.getByTestId('redteam-finding-item-0').textContent).toContain('满载 60min 实测 118C');
    expect(screen.getByTestId('redteam-finding-item-0').textContent).toContain('增加铜箔面积并补测热成像');

    // Synchronous callback assertion for 转建问题单 (no lazy-drawer timeout)
    fireEvent.click(screen.getByTestId('redteam-convert-issue-0'));
    await waitFor(() => {
      expect(onConvertFindingToIssue).toHaveBeenCalledTimes(1);
    });
    expect(onConvertFindingToIssue.mock.calls[0][0]).toMatchObject({
      projectId: 'PRJ-898',
      severity: 'S0',
      priority: 'P0',
    });
    expect(screen.getByTestId('redteam-finding-converted-0').textContent).toContain('已转建');

    // Red-team actions must never mutate node status or trigger onNodeUpdated
    expect(onNodeUpdated).not.toHaveBeenCalled();

    // Edit & submit deliverable markdown
    fireEvent.click(screen.getByTestId('agent-deliverable-edit-101'));
    fireEvent.change(screen.getByTestId('agent-deliverable-textarea-101'), {
      target: { value: '# 更新后的架构方案' },
    });
    fireEvent.click(screen.getByTestId('agent-deliverable-submit-101'));

    await waitFor(() => {
      expect(saveDeliverableContent).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'PRJ-898',
          nodeKey: 'tr1_review',
          deliverableId: 101,
          contentMarkdown: '# 更新后的架构方案',
          status: 'submitted',
          expectedLockVersion: 2,
        }),
      );
    });
    expect(screen.getByTestId('agent-deliverable-status-101').textContent).toBe('已提审');

    // Trigger AI draft & AI review events
    fireEvent.click(screen.getByTestId('btn-request-ai-draft'));
    await waitFor(() => {
      expect(triggerAgentEvent).toHaveBeenCalledWith({
        projectId: 'PRJ-898',
        nodeKey: 'tr1_review',
        eventType: 'draft_requested',
      });
    });

    fireEvent.click(screen.getByTestId('btn-request-ai-review'));
    await waitFor(() => {
      expect(triggerAgentEvent).toHaveBeenCalledWith({
        projectId: 'PRJ-898',
        nodeKey: 'tr1_review',
        eventType: 'review_requested',
      });
    });
  });

  it('clears stale drawerData when switching project or node and the new load fails, preventing cross-project finding conversion', async () => {
    const loadAgentDrawer = vi.fn().mockImplementation(async ({ projectId, nodeKey }) => {
      if (projectId === 'PRJ-898' && nodeKey === 'tr1_review') {
        return makeAgentDrawerResponse();
      }
      if (projectId === 'PRJ-999') {
        throw new Error('项目 B 节点读取失败');
      }
      throw new Error('节点 TR2 读取失败');
    });
    const onConvertFindingToIssue = vi.fn();

    const nodeA = makeNode();
    const { rerender } = render(
      <EditableNodeDrawer
        open
        embedded
        node={nodeA}
        onClose={() => {}}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('redteam-finding-item-0').textContent).toContain('功放芯片结温超标');
      expect(screen.getByTestId('agent-deliverable-card-101')).toBeTruthy();
    });

    // Switch to Project B whose load fails: Project A's deliverables & findings must be cleared
    const nodeB: IpdWorkflowNodeDetail = {
      ...nodeA,
      projectWorkItemId: 'PRJ-999',
      projectName: '声学传感器三代',
    };
    rerender(
      <EditableNodeDrawer
        open
        embedded
        node={nodeB}
        onClose={() => {}}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('node-agent-error').textContent).toContain('项目 B 节点读取失败');
    });
    expect(screen.queryByTestId('agent-deliverable-card-101')).toBeNull();
    expect(screen.queryByTestId('redteam-finding-item-0')).toBeNull();
    expect(screen.queryByTestId('redteam-convert-issue-0')).toBeNull();
    expect(onConvertFindingToIssue).not.toHaveBeenCalled();

    // Switch back to Project A (loads cleanly), then switch to another node whose load fails
    rerender(
      <EditableNodeDrawer
        open
        embedded
        node={nodeA}
        onClose={() => {}}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('redteam-finding-item-0').textContent).toContain('功放芯片结温超标');
    });

    const nodeA2: IpdWorkflowNodeDetail = {
      ...nodeA,
      nodeKey: 'tr2_review',
      code: 'TR2',
      name: 'TR2 详细设计评审',
    };
    rerender(
      <EditableNodeDrawer
        open
        embedded
        node={nodeA2}
        onClose={() => {}}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('node-agent-error').textContent).toContain('节点 TR2 读取失败');
    });
    expect(screen.queryByTestId('agent-deliverable-card-101')).toBeNull();
    expect(screen.queryByTestId('redteam-finding-item-0')).toBeNull();
    expect(screen.queryByTestId('redteam-convert-issue-0')).toBeNull();
  });

  it('ignores stale out-of-order responses and mismatched project/node payloads when switching projects', async () => {
    const deferred: { resolveProjectA?: (value: IpdNodeAgentDrawerResponse) => void } = {};
    const loadAgentDrawer = vi.fn().mockImplementation(({ projectId }) => {
      if (projectId === 'PRJ-898') {
        return new Promise<IpdNodeAgentDrawerResponse>((resolve) => {
          deferred.resolveProjectA = resolve;
        });
      }
      if (projectId === 'PRJ-999') {
        return Promise.reject(new Error('项目 B 网络异常'));
      }
      // Simulate a mismatched response returning PRJ-898 data for PRJ-777
      return Promise.resolve(makeAgentDrawerResponse());
    });
    const onConvertFindingToIssue = vi.fn();

    const nodeA = makeNode();
    const { rerender } = render(
      <EditableNodeDrawer
        open
        embedded
        node={nodeA}
        onClose={() => {}}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{ loadAgentDrawer }}
      />,
    );

    const nodeB: IpdWorkflowNodeDetail = {
      ...nodeA,
      projectWorkItemId: 'PRJ-999',
      projectName: '声学传感器三代',
    };
    rerender(
      <EditableNodeDrawer
        open
        embedded
        node={nodeB}
        onClose={() => {}}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('node-agent-error').textContent).toContain('项目 B 网络异常');
    });

    // Late resolution from Project A must be discarded and never pollute Project B
    deferred.resolveProjectA?.(makeAgentDrawerResponse());
    await waitFor(() => {
      expect(screen.getByTestId('node-agent-error').textContent).toContain('项目 B 网络异常');
    });
    expect(screen.queryByTestId('agent-deliverable-card-101')).toBeNull();
    expect(screen.queryByTestId('redteam-finding-item-0')).toBeNull();
    expect(screen.queryByTestId('redteam-convert-issue-0')).toBeNull();

    // Mismatched payload (response projectId !== active projectId) must also be rejected
    const nodeC: IpdWorkflowNodeDetail = {
      ...nodeA,
      projectWorkItemId: 'PRJ-777',
      projectName: '声学传感器四代',
    };
    rerender(
      <EditableNodeDrawer
        open
        embedded
        node={nodeC}
        onClose={() => {}}
        onConvertFindingToIssue={onConvertFindingToIssue}
        api={{ loadAgentDrawer }}
      />,
    );

    await waitFor(() => {
      expect(loadAgentDrawer).toHaveBeenCalledWith({ projectId: 'PRJ-777', nodeKey: 'tr1_review' });
    });
    expect(screen.queryByTestId('agent-deliverable-card-101')).toBeNull();
    expect(screen.queryByTestId('redteam-finding-item-0')).toBeNull();
    expect(screen.queryByTestId('redteam-convert-issue-0')).toBeNull();
    expect(onConvertFindingToIssue).not.toHaveBeenCalled();
  });
});

describe('ProjectDetailNodeSheet lazy NodeAgentSections mount', () => {
  it('uploads local text on a synced node without enabling external actions', async () => {
    const loadAgentDrawer = vi.fn().mockResolvedValue(makeAgentDrawerResponse());
    const saveDeliverableContent = vi.fn().mockResolvedValue({
      eventEmitted: false, deliverable: { ...makeAgentDrawerResponse().deliverables[0], id: 104, deliverableName: '说明.md' },
    });
    const node = { ...makeNode(), source: 'meegle' as const };
    const api = { loadAgentDrawer, saveDeliverableContent };
    const view = (canEditDeliverables: boolean) => <EditableNodeDrawer open embedded node={node}
      canEditDeliverables={canEditDeliverables} onClose={vi.fn()} api={api} />;
    const { rerender } = render(view(true));
    const input = await screen.findByLabelText(/上传本地交付件/);
    expect(screen.queryByTestId('btn-request-ai-draft')).toBeNull();
    expect(screen.getByTestId('agent-deliverable-edit-101')).toBeTruthy();
    fireEvent.change(input, { target: { files: [{ name: '说明.md', size: 4, text: async () => 'test' }] } });
    await screen.findByTestId('agent-deliverable-edit-104');
    expect(saveDeliverableContent).toHaveBeenCalledWith({
      projectId: node.projectWorkItemId, nodeKey: node.nodeKey, deliverableName: '说明.md',
      contentMarkdown: 'test', status: 'draft',
    });
    rerender(view(false));
    expect(screen.queryByLabelText(/上传本地交付件/)).toBeNull();
    expect(screen.queryByTestId('agent-deliverable-edit-101')).toBeNull();
  });

  it('mounts NodeAgentSections asynchronously with AI buttons, markdown edit/save callback, and red-team findings', async () => {
    const project = { ...nativeProject, id: 'PRJ-898', source: 'native' as const };
    const node = { ...devNodes[0], k: 'tr1_review', n: 'TR1 技术方案评审' };
    const nodeDetail = makeNode();
    const loadAgentDrawer = vi.fn().mockResolvedValue(makeAgentDrawerResponse());
    const saveDeliverableContent = vi.fn().mockImplementation(async (input) => ({
      deliverable: {
        ...makeAgentDrawerResponse().deliverables[0],
        contentMarkdown: input.contentMarkdown,
        status: input.status ?? 'draft',
        lockVersion: 3,
      },
      eventEmitted: false,
    }));
    const triggerAgentEvent = vi.fn().mockResolvedValue({
      ok: true as const,
      projectId: 'PRJ-898',
      nodeKey: 'tr1_review',
      eventType: 'draft_requested' as const,
      createdAt: '2026-12-16T00:00:00Z',
    });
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
        agentApi={{
          loadAgentDrawer,
          saveDeliverableContent,
          triggerAgentEvent,
        }}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('node-agent-sections')).toBeTruthy();
      expect(screen.getByTestId('btn-request-ai-draft')).toBeTruthy();
      expect(screen.getByTestId('btn-request-ai-review')).toBeTruthy();
      expect(screen.getByTestId('redteam-verdict-lamp').textContent).toBe('命中否决');
      expect(screen.getByTestId('redteam-finding-item-0').textContent).toContain('功放芯片结温超标');
    });

    fireEvent.click(screen.getByTestId('btn-request-ai-draft'));
    await waitFor(() => {
      expect(triggerAgentEvent).toHaveBeenCalledWith({
        projectId: 'PRJ-898',
        nodeKey: 'tr1_review',
        eventType: 'draft_requested',
      });
    });

    fireEvent.click(screen.getByTestId('agent-deliverable-edit-101'));
    fireEvent.change(screen.getByTestId('agent-deliverable-textarea-101'), {
      target: { value: '# 新版交付件正文' },
    });
    fireEvent.click(screen.getByTestId('agent-deliverable-save-101'));

    await waitFor(() => {
      expect(saveDeliverableContent).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: 'PRJ-898',
          nodeKey: 'tr1_review',
          deliverableId: 101,
          contentMarkdown: '# 新版交付件正文',
        }),
      );
      expect(onUpdated).toHaveBeenCalledTimes(1);
    });
  });
});
