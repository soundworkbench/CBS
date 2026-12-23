// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { resolveProjectDetailTab } from '../src/client/components/projectDetailModel';
import { ProjectDocsWorkspace, DeliverablePreviewModal } from '../src/client/ipd/ProjectDocsWorkspace';
import { NativeNodeDeliverablesCard } from '../src/client/ipd/NativeNodeDeliverablesCard';
import { IpdApiError, setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { injectAllWorkbenchApiClients } from '../src/client/api/injectAllApiClients';
import { setIpdOpsApiClient } from '../src/client/ipd-ops/ipdOpsApi';
import type { IpdAgentDeliverableRecord, ProjectDocsListResultDto } from '../src/client/ipd/ipdClientTypes';
import { devNodes, makeMockApiClient, nativeProject, snapshot } from './fixtures/projectDetail';

vi.mock('../src/client/collab-ops/index', () => ({ EntityCommentThread: () => null }));

afterEach(() => {
  cleanup();
  setIpdApiClient(null);
  vi.restoreAllMocks();
});

function makeDocsListFixture(): ProjectDocsListResultDto {
  return {
    project: {
      projectId: nativeProject.id,
      name: nativeProject.n,
      stage: 'develop',
      status: 'active',
      source: 'native',
    },
    stages: [
      { stageKey: 'develop', stageLabel: '开发EVT', nodeCount: 2, uploadedCount: 2, totalCount: 3 },
      { stageKey: 'verify', stageLabel: '验证DVT', nodeCount: 1, uploadedCount: 0, totalCount: 1 },
    ],
    nodes: [
      {
        nodeKey: devNodes[0].k,
        code: devNodes[0].t,
        name: devNodes[0].n,
        stageKey: 'develop',
        stageLabel: '开发EVT',
        nodeType: 'activity',
        status: 'done',
        ownerRole: '硬件工程师',
      },
      {
        nodeKey: devNodes[1].k,
        code: devNodes[1].t,
        name: devNodes[1].n,
        stageKey: 'develop',
        stageLabel: '开发EVT',
        nodeType: 'activity',
        status: 'in_progress',
        ownerRole: '嵌入式软件',
      },
    ],
    items: [
      {
        id: 201,
        projectId: nativeProject.id,
        nodeKey: devNodes[0].k,
        nodeCode: devNodes[0].t,
        nodeName: devNodes[0].n,
        stageKey: 'develop',
        stageLabel: '开发EVT',
        nodeType: 'activity',
        deliverableName: '原理图评审记录',
        artifactKind: 'document',
        artifactRefId: 'DOC-201',
        isRequired: true,
        status: 'verified',
        lastVerifiedStatus: 'pass',
        lockVersion: 2,
        hasContent: true,
        hasMarkdown: true,
        contentLength: 36,
        artifactUrl: null,
        previewUrl: `/api/plmWorkbench:ipdDeliverablePreview?projectId=${nativeProject.id}&deliverableId=201`,
        attachments: [],
        updatedAt: '2026-12-20T10:00:00Z',
        owner: { userId: 'u1', role: '硬件工程师' },
        contentMarkdown: '# 原理图评审结论\n\n电源滤波与地平面隔离已核对通过。',
      },
      {
        id: 202,
        projectId: nativeProject.id,
        nodeKey: devNodes[1].k,
        nodeCode: devNodes[1].t,
        nodeName: devNodes[1].n,
        stageKey: 'develop',
        stageLabel: '开发EVT',
        nodeType: 'activity',
        deliverableName: 'BOM 清单核对表',
        artifactKind: 'document',
        artifactRefId: 'DOC-202',
        isRequired: true,
        status: 'submitted',
        lastVerifiedStatus: 'pending',
        lockVersion: 1,
        hasContent: true,
        hasMarkdown: false,
        contentLength: 0,
        artifactUrl: null,
        previewUrl: `/api/plmWorkbench:ipdDeliverablePreview?projectId=${nativeProject.id}&deliverableId=202`,
        attachments: [
          {
            id: 'att-csv-1',
            filename: 'bom-check.csv',
            mimeType: 'text/csv',
            sizeBytes: 128,
            downloadUrl: '/api/workbenchShell:attachmentsGet?id=att-csv-1',
            previewUrl: `/api/plmWorkbench:ipdDeliverablePreview?projectId=${nativeProject.id}&deliverableId=202&attachmentId=att-csv-1`,
          },
        ],
        updatedAt: '2026-12-21T08:00:00Z',
        owner: { userId: 'u2', role: '嵌入式软件' },
      },
      {
        id: null,
        projectId: nativeProject.id,
        nodeKey: 'node_verify_1',
        nodeCode: 'DVT-1',
        nodeName: '环境可靠性测试',
        stageKey: 'verify',
        stageLabel: '验证DVT',
        nodeType: 'activity',
        deliverableName: '高低温测试报告',
        artifactKind: 'document',
        artifactRefId: '',
        isRequired: true,
        status: 'pending',
        lastVerifiedStatus: 'pending',
        lockVersion: 0,
        hasContent: false,
        hasMarkdown: false,
        contentLength: 0,
        artifactUrl: null,
        previewUrl: null,
        attachments: [],
        updatedAt: null,
        owner: { userId: null, role: '测试负责人' },
      },
    ],
    total: 3,
    byNodeSummary: {
      [devNodes[0].k]: {
        nodeKey: devNodes[0].k,
        nodeCode: devNodes[0].t,
        nodeName: devNodes[0].n,
        stageKey: 'develop',
        stageLabel: '开发EVT',
        uploadedCount: 1,
        totalCount: 1,
        primaryDoc: {
          id: 201,
          deliverableName: '原理图评审记录',
          status: 'verified',
          hasContent: true,
          updatedAt: '2026-12-20T10:00:00Z',
          previewUrl: `/api/plmWorkbench:ipdDeliverablePreview?projectId=${nativeProject.id}&deliverableId=201`,
          attachmentCount: 0,
        },
      },
      [devNodes[1].k]: {
        nodeKey: devNodes[1].k,
        nodeCode: devNodes[1].t,
        nodeName: devNodes[1].n,
        stageKey: 'develop',
        stageLabel: '开发EVT',
        uploadedCount: 1,
        totalCount: 1,
        primaryDoc: {
          id: 202,
          deliverableName: 'BOM 清单核对表',
          status: 'submitted',
          hasContent: true,
          updatedAt: '2026-12-21T08:00:00Z',
          previewUrl: `/api/plmWorkbench:ipdDeliverablePreview?projectId=${nativeProject.id}&deliverableId=202`,
          attachmentCount: 1,
        },
      },
    },
  };
}

describe('Issue #815 Batch 2: Project Docs Workspace, Widescreen Preview Modal & Overview Node Docs', () => {
  it('supports single-doc reading (Markdown/CSV, keyboard navigation, verify) and continuous stage reading (batch submit + ZIP)', async () => {
    expect(resolveProjectDetailTab('docs')).toBe('docs');
    expect(resolveProjectDetailTab('documents')).toBe('docs');

    const docsFixture = makeDocsListFixture();
    const batchSubmitSpy = vi.fn().mockResolvedValue({
      projectId: nativeProject.id,
      stage: 'develop',
      submittedIds: [202],
      submittedCount: 1,
      skipped: [{ deliverableId: 201, reason: 'already_verified' }],
      skippedCount: 1,
      eventsEmitted: 1,
    });
    const zipSpy = vi.fn();
    const saveSpy = vi.fn().mockResolvedValue({
      deliverable: { id: 202, status: 'verified', lastVerifiedStatus: 'pass', lockVersion: 2 },
      eventEmitted: false,
    });

    const createObjectUrl = vi.fn(() => 'blob:mock-url');
    const revokeObjectUrl = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });

    const mockClient = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: unknown }) => {
        if (cfg.url.includes('ipdProjectDocsList')) {
          const items = cfg.params?.onlyUploaded === 'true'
            ? docsFixture.items.filter((i) => i.hasContent)
            : docsFixture.items;
          return { data: { data: { ...docsFixture, items, total: items.length } } };
        }
        if (cfg.url.includes('ipdDeliverablePreview')) {
          if (String(cfg.params?.deliverableId) === '201') {
            return {
              data: new Blob(['# 原理图评审结论\n\n电源滤波与地平面隔离已核对通过。'], { type: 'text/markdown; charset=utf-8' }),
              headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'inline; filename="review.md"' },
            };
          }
          return {
            data: new Blob(['料号,名称,数量\nR101,贴片电阻,4'], { type: 'text/csv; charset=utf-8' }),
            headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'inline; filename="bom-check.csv"' },
          };
        }
        if (cfg.url.includes('ipdStageDeliverablesBatchSubmit')) {
          return { data: { data: await batchSubmitSpy(cfg.data) } };
        }
        if (cfg.url.includes('ipdStageDeliverablesZip')) {
          zipSpy(cfg.params);
          return {
            data: new Blob(['PK\x03\x04'], { type: 'application/zip' }),
            headers: { 'content-type': 'application/zip', 'content-disposition': 'attachment; filename="develop.zip"' },
          };
        }
        if (cfg.url.includes('ipdDeliverableContentSave')) {
          return { data: { data: await saveSpy(cfg.data) } };
        }
        return { data: { data: {} } };
      }),
    };
    setIpdApiClient(mockClient as any);

    render(<ProjectDocsWorkspace projectId={nativeProject.id} canEdit onToast={vi.fn()} />);

    // First uploaded doc loads and renders Markdown via SafeMarkdownPreview
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('原理图评审记录');
      expect(screen.getByTestId('safe-markdown-preview').textContent).toContain('电源滤波与地平面隔离已核对通过');
    });

    // Only-uploaded switch filters out un-uploaded docs
    expect(screen.getByText('高低温测试报告')).toBeTruthy();
    fireEvent.click(screen.getByTestId('docs-only-uploaded-toggle'));
    expect(screen.queryByText('高低温测试报告')).toBeNull();

    // Keyboard ArrowDown switches to next doc (CSV preview)
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('BOM 清单核对表');
      expect(screen.getByTestId('doc-preview-csv').textContent).toContain('贴片电阻');
    });

    // Single-doc verify calls ipdDeliverableContentSave
    fireEvent.click(screen.getByTestId('single-doc-verify-btn'));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({ projectId: nativeProject.id, deliverableId: 202, status: 'verified' }),
      );
    });

    // Switch to continuous stage reading mode (整阶段连读)
    fireEvent.click(screen.getByRole('button', { name: '整阶段连读' }));
    await waitFor(() => {
      expect(screen.getByTestId('project-docs-stage-reader')).toBeTruthy();
      expect(screen.getByTestId('stage-reader-outline').textContent).toContain('1. 原理图评审记录');
      expect(screen.getByTestId('stage-reader-outline').textContent).toContain('2. BOM 清单核对表');
    });

    // Batch submit & ZIP download
    fireEvent.click(screen.getByTestId('stage-batch-submit-btn'));
    await waitFor(() => {
      expect(batchSubmitSpy).toHaveBeenCalledWith({ projectId: nativeProject.id, stage: 'develop' });
      expect(screen.getByTestId('stage-batch-submit-result').textContent).toContain('本阶段已批量提审 1 份，跳过 1 份');
    });

    fireEvent.click(screen.getByTestId('stage-zip-download-btn'));
    await waitFor(() => {
      expect(zipSpy).toHaveBeenCalledWith({ projectId: nativeProject.id, stage: 'develop' });
    });

    vi.unstubAllGlobals();
  });

  it('opens widescreen preview modal from NativeNodeDeliverablesCard filename click, supports arrow keys & Esc, and preserves draft on 409 upstream review block', async () => {
    const mockClient = {
      request: vi.fn(async (cfg: { url: string }) => {
        if (cfg.url.includes('ipdDeliverablePreview')) {
          return {
            data: new Blob(['# 设计说明\n\n测试正文'], { type: 'text/markdown; charset=utf-8' }),
            headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'inline; filename="spec.md"' },
          };
        }
        return { data: { data: {} } };
      }),
    };
    setIpdApiClient(mockClient as any);

    const preset: IpdAgentDeliverableRecord = {
      id: 11,
      projectId: nativeProject.id,
      nodeKey: devNodes[1].k,
      deliverableName: '软件架构设计',
      isRequired: true,
      artifactKind: 'document',
      artifactRefId: '',
      status: 'submitted',
      lastVerifiedStatus: 'pending',
      lockVersion: 1,
      contentMarkdown: null,
      artifactUrl: null,
      attachments: [
        { id: 'att-1', filename: 'arch.md' },
        { id: 'att-2', filename: 'notes.txt' },
      ],
      aiDraftMeta: null,
      updatedAt: null,
    };

    const loadAgentDrawer = vi.fn().mockResolvedValue({
      projectId: nativeProject.id,
      nodeKey: devNodes[1].k,
      nodeReadonly: false,
      deliverables: [preset],
      latestReviewFinding: null,
    });

    // Simulate 409 upstream review block on submitted upload -> fallback draft save
    const saveDeliverableContent = vi.fn(async (input: { status?: string }) => {
      if (input.status === 'submitted') {
        throw new IpdApiError(409, 'UPSTREAM_REVIEW_INCOMPLETE', '上游 TR1 评审尚未通过');
      }
      return {
        eventEmitted: false,
        deliverable: {
          ...preset,
          status: 'draft' as const,
          lockVersion: 2,
          attachments: [...(preset.attachments ?? []), { id: 'att-3', filename: 'new-doc.md' }],
        },
      };
    });

    const onOpenInDocsTab = vi.fn();
    render(
      <NativeNodeDeliverablesCard
        projectId={nativeProject.id}
        nodeKey={devNodes[1].k}
        initialItems={[{ name: '软件架构设计', status: '已提审', blocked: false }]}
        docsEditable
        api={{ loadAgentDrawer, saveDeliverableContent }}
        onOpenInDocsTab={onOpenInDocsTab}
      />,
    );

    // Click filename -> opens widescreen preview modal
    const fileBtn = await screen.findByTestId('deliverable-preview-file-att-1');
    fireEvent.click(fileBtn);

    await waitFor(() => {
      expect(screen.getByTestId('deliverable-preview-modal')).toBeTruthy();
      expect(screen.getByTestId('preview-modal-title').textContent).toBe('arch.md');
      expect(screen.getByTestId('preview-modal-counter').textContent).toBe('1 / 2');
    });

    // ArrowRight switches to second attachment
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => {
      expect(screen.getByTestId('preview-modal-title').textContent).toBe('notes.txt');
      expect(screen.getByTestId('preview-modal-counter').textContent).toBe('2 / 2');
    });

    // Jump to docs tab closes modal and invokes callback
    fireEvent.click(screen.getByTestId('preview-modal-goto-docs'));
    expect(onOpenInDocsTab).toHaveBeenCalledWith(
      expect.objectContaining({ deliverableId: 11, nodeKey: devNodes[1].k, deliverableName: '软件架构设计' }),
    );
    expect(screen.queryByTestId('deliverable-preview-modal')).toBeNull();

    // Upload file with 409 upstream review block -> preserves file as draft with clear Chinese notice
    const fileInput = screen.getByLabelText('软件架构设计 上传文件');
    fireEvent.change(fileInput, { target: { files: [new File(['# draft'], 'new-doc.md')] } });

    await waitFor(() => {
      expect(saveDeliverableContent).toHaveBeenCalledTimes(2);
      expect(saveDeliverableContent).toHaveBeenNthCalledWith(1, expect.objectContaining({ status: 'submitted' }));
      expect(saveDeliverableContent).toHaveBeenNthCalledWith(2, expect.objectContaining({ status: 'draft' }));
      expect(screen.getByTestId('native-deliverable-notice').textContent).toContain('文件已上传并保留为草稿');
      expect(screen.getByTestId('native-deliverable-notice').textContent).toContain('上游 TR1 评审尚未通过');
    });
  });

  it('surfaces byNodeSummary counts, pure text status pills and clickable file chips on ProjectDetailPage overview', async () => {
    const docsFixture = makeDocsListFixture();
    const baseApi = makeMockApiClient(vi.fn());
    const apiClient = {
      request: vi.fn(async (cfg: { url: string; method?: string; params?: Record<string, unknown>; data?: unknown }) => {
        if (cfg.url.includes('ipdProjectDocsList')) {
          return { data: { data: docsFixture } };
        }
        if (cfg.url.includes('ipdDeliverablePreview')) {
          return {
            data: new Blob(['# 原理图评审结论\n\n电源滤波与地平面隔离已核对通过。'], { type: 'text/markdown; charset=utf-8' }),
            headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'inline; filename="review.md"' },
          };
        }
        return baseApi.request(cfg as any);
      }),
    };

    injectAllWorkbenchApiClients(apiClient as any);
    setIpdApiClient(apiClient as any);
    setIpdOpsApiClient(apiClient as any);

    const { container } = render(
      <div className="sw-workbench-root sw-rd-root cry-rd-root">
        <ProjectDetailPage
          projectId={nativeProject.id}
          snapshot={snapshot}
          apiClient={apiClient as any}
          currentUser={{ id: '101', isAdmin: true }}
          canWrite
          onBack={vi.fn()}
          onSwitchProject={vi.fn()}
          onNavigateToPlm={vi.fn()}
        />
      </div>,
    );

    // Overview node rows render uploaded count, pure text status pill (zero dots), and primary doc chip
    await waitFor(() => {
      const summaryEl = container.querySelector(`[data-node-docs-summary="${devNodes[0].k}"]`);
      expect(summaryEl).toBeTruthy();
      expect(container.querySelector(`[data-node-doc-count="${devNodes[0].k}"]`)?.textContent).toBe('1/1');
      expect(container.querySelector(`[data-node-doc-status="${devNodes[0].k}"]`)?.textContent).toBe('已核验');
      expect(summaryEl?.querySelector('.sw-status-dot')).toBeNull();
    });

    // Clicking primary file chip directly opens widescreen preview modal
    const chip = container.querySelector(`[data-overview-doc-chip="${devNodes[0].k}"]`) as HTMLButtonElement;
    expect(chip).toBeTruthy();
    fireEvent.click(chip);

    await waitFor(() => {
      expect(screen.getByTestId('deliverable-preview-modal')).toBeTruthy();
      expect(screen.getByTestId('preview-modal-title').textContent).toBe('原理图评审记录');
    });

    // Pressing Escape closes the preview modal
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByTestId('deliverable-preview-modal')).toBeNull();
    });
  });

  it('renders clear download guide for unsupported attachment formats in DeliverablePreviewModal', async () => {
    const mockClient = {
      request: vi.fn(async () => ({
        data: new Blob(['binary'], { type: 'application/octet-stream' }),
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': 'attachment; filename="schematic.docx"',
        },
      })),
    };
    setIpdApiClient(mockClient as any);

    render(
      <DeliverablePreviewModal
        open
        projectId={nativeProject.id}
        items={[
          {
            key: 'doc:301',
            deliverableId: 301,
            deliverableName: '设计规格书',
            nodeKey: devNodes[0].k,
            hasContent: true,
            attachmentId: 'att-docx',
            attachmentFilename: 'schematic.docx',
          },
        ]}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('doc-preview-unsupported')).toBeTruthy();
      expect(screen.getByTestId('doc-preview-unsupported').textContent).toContain('暂不支持浏览器内联预览');
      expect(screen.getByRole('button', { name: '下载原文件' })).toBeTruthy();
    });
  });

  it('applies initialDocTarget once and allows switching docs via tree click, prev/next buttons, and arrow keys without snapping back', async () => {
    const docsFixture = makeDocsListFixture();
    const mockClient = {
      request: vi.fn(async (cfg: { url: string; params?: Record<string, unknown> }) => {
        if (cfg.url.includes('ipdProjectDocsList')) {
          return { data: { data: docsFixture } };
        }
        if (cfg.url.includes('ipdDeliverablePreview')) {
          if (String(cfg.params?.deliverableId) === '201') {
            return {
              data: new Blob(['# 原理图评审结论'], { type: 'text/markdown; charset=utf-8' }),
              headers: { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': 'inline; filename="review.md"' },
            };
          }
          return {
            data: new Blob(['料号,名称\nR101,贴片电阻'], { type: 'text/csv; charset=utf-8' }),
            headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'inline; filename="bom-check.csv"' },
          };
        }
        return { data: { data: {} } };
      }),
    };
    setIpdApiClient(mockClient as any);

    const initialTarget = {
      deliverableId: 201,
      nodeKey: devNodes[0].k,
      deliverableName: '原理图评审记录',
    };

    render(
      <ProjectDocsWorkspace
        projectId={nativeProject.id}
        initialDocTarget={initialTarget}
        canEdit
        onToast={vi.fn()}
      />,
    );

    // Initial target is applied on load
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('原理图评审记录');
    });

    // Clicking another doc in the sidebar switches and stays on it
    fireEvent.click(screen.getByRole('button', { name: /BOM 清单核对表/ }));
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('BOM 清单核对表');
    });

    // Next button switches to the third doc
    fireEvent.click(screen.getByTestId('docs-next-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('高低温测试报告');
    });

    // Prev button returns to the second doc
    fireEvent.click(screen.getByTestId('docs-prev-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('BOM 清单核对表');
    });

    // ArrowDown and ArrowUp navigate without snapping back to initialTarget
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('高低温测试报告');
    });
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('BOM 清单核对表');
    });

    // Toggling filter while keeping the current doc valid does not snap back to initialTarget
    fireEvent.click(screen.getByTestId('docs-only-uploaded-toggle'));
    await waitFor(() => {
      expect(screen.getByTestId('single-doc-title').textContent).toBe('BOM 清单核对表');
    });
  });
});
