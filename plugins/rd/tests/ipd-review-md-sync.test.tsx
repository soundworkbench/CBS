// @vitest-environment jsdom
import React from 'react';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachmentBindings } from '../../workbench-shell/src/shared/server-registry';
import { ProjectDetailNodeSheet } from '../src/client/components/ProjectDetailNodeSheet';
import { EditableNodeDrawer } from '../src/client/ipd/EditableNodeDrawer';
import { FormalReviewFlowPanel, type FormalReviewFlowApi } from '../src/client/ipd/FormalReviewFlowPanel';
import { auditDeliverablesDimension } from '../src/server/ai-prereview/audit-ipd-deliverables';
import { STAGE_MAPPING } from '../src/server/ai-prereview/audit-ipd-dimensions';
import { auditReviewNode } from '../src/server/ai-prereview/node-audit';
import {
  buildAutoMarkdownFilename,
  fileDetailsByDeliverable,
  registerDeliverableDomain,
} from '../src/server/ipd/deliverable-attachments';
import { loadNodeAgentDrawer, saveNodeDeliverableContent } from '../src/server/ipd/node-agent-drawer-service';
import { computeMcpCapabilitiesFromRoles, getMcpToolByName, rdMcpAuditLogsCollection } from '../src/server/mcp';
import { forProjectViewer } from '../src/server/project-scope';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

afterEach(() => {
  cleanup();
});

function setupMockAttachments(db: ReturnType<typeof createSchemaEnforcingMockDb>) {
  const app = { resourceManager: {} };
  const unregister = registerDeliverableDomain(app.resourceManager, db as unknown as Database);
  const bindings = attachmentBindings(app);
  const filesCol = db.collection({
    name: 'sw_attachments',
    fields: ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'mime_type', 'size_bytes', 'deleted_at', 'created_at']
      .map((name) => ({ name, type: 'string' })),
  });
  const removedIds: string[] = [];
  bindings.service = {
    register: vi.fn(async (_ctx, input) => {
      const id = randomUUID();
      await filesCol.model.create({
        id,
        filename: input.filename,
        mime_type: input.mimeType,
        size_bytes: Buffer.from(input.contentBase64, 'base64').length,
        entity_type: input.entityType,
        entity_id: input.entityId,
        domain: input.domain,
        visibility: input.visibility,
        deleted_at: null,
        created_at: new Date().toISOString(),
      });
      return { ...input, id } as any;
    }),
    delete: vi.fn(async (_ctx, { id }) => {
      removedIds.push(id);
      return { id };
    }),
    list: vi.fn(),
    thumbnail: vi.fn(),
    get: vi.fn(),
  };
  return { unregister, filesModel: filesCol.model, removedIds };
}

describe('Issue #816: auto-sync .md attachments, IPD Agent Step 2 prereview, and single deliverable card', () => {
  it('auto-syncs and overwrites sanitized .md attachment on MCP ipd_deliverable_upsert while preserving user PDF', async () => {
    const db = createSchemaEnforcingMockDb();
    db.collection(rdMcpAuditLogsCollection);
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'PRJ-816',
      name: '声学项目',
      template_key: 'flow-a',
      source: 'native',
      status: 'open',
      project_members: [{ userId: '7' }],
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'PRJ-816',
      node_key: 'node_3_10',
      name: '3.10 产品总设计方案评审',
      status: 'in_progress',
      source: 'native',
      raw_json: { deliverables: ['总设计/方案说明书'] },
    });

    const { unregister, filesModel, removedIds } = setupMockAttachments(db);
    const tool = getMcpToolByName('ipd_deliverable_upsert')!;
    const agentAuth = {
      keyId: 'k1',
      keyPrefix: 'sw_',
      keyName: 'ipd-agent',
      userId: '7',
      numericUserId: 7,
      displayName: 'IPD 智能体',
      roles: ['rd_ipd_agent'],
      ...computeMcpCapabilitiesFromRoles(['rd_ipd_agent'], true),
    };

    expect(buildAutoMarkdownFilename('总设计/方案说明书')).toBe('总设计_方案说明书.md');

    const first = (
      await tool.execute(
        db as unknown as Database,
        {
          project_id: 'PRJ-816',
          node_key: 'node_3_10',
          deliverable_name: '总设计/方案说明书',
          content_markdown: '# v1\n\n详细方案',
          status: 'draft',
        },
        agentAuth,
        new AbortController().signal,
      )
    ).data as any;

    expect(first.attachments).toHaveLength(1);
    expect(first.attachments[0].filename).toBe('总设计_方案说明书.md');
    const firstMdId = first.attachments[0].id as string;

    // Simulate an existing user-uploaded PDF alongside the auto-synced .md attachment
    const pdfId = randomUUID();
    await filesModel.create({
      id: pdfId,
      filename: '原理图.pdf',
      mime_type: 'application/pdf',
      size_bytes: 128,
      entity_type: 'node_deliverable',
      entity_id: String(first.deliverable_id),
      domain: 'rd_deliverables',
      visibility: 'domain',
      deleted_at: null,
      created_at: new Date().toISOString(),
    });
    await db.getCollection('rd_node_deliverables').model.update(
      { active_attachment_ids: [pdfId, firstMdId] },
      { where: { id: first.deliverable_id } },
    );

    const second = (
      await tool.execute(
        db as unknown as Database,
        {
          project_id: 'PRJ-816',
          node_key: 'node_3_10',
          deliverable_id: first.deliverable_id,
          content_markdown: '# v2\n\n更新后方案',
          lock_version: 1,
          status: 'draft',
        },
        agentAuth,
        new AbortController().signal,
      )
    ).data as any;

    expect(second.attachments.map((a: any) => a.filename).sort()).toEqual(['原理图.pdf', '总设计_方案说明书.md']);
    const secondMd = second.attachments.find((a: any) => a.filename === '总设计_方案说明书.md');
    expect(secondMd.id).not.toBe(firstMdId);
    expect(removedIds).toContain(firstMdId);

    const rows = db._tables.get('rd_node_deliverables')!;
    const details = await fileDetailsByDeliverable(db as unknown as Database, rows);
    const mdDetail = details.get(String(first.deliverable_id))?.find((f) => f.filename === '总设计_方案说明书.md');
    expect(mdDetail?.mimeType).toBe('text/markdown');
    unregister();
  });

  it('auto-syncs .md attachment on web saveNodeDeliverableContent without duplicating across revisions', async () => {
    const db = createSchemaEnforcingMockDb();
    await db.getCollection('rd_projects').model.create({
      work_item_id: 'PRJ-WEB',
      name: '网页项目',
      template_key: 'flow-a',
      source: 'native',
      status: 'open',
      project_members: [{ userId: '7' }],
    });
    await db.getCollection('rd_workflow_nodes').model.create({
      project_work_item_id: 'PRJ-WEB',
      node_key: 'node_3_10',
      name: '3.10 产品总设计方案评审',
      status: 'in_progress',
      source: 'native',
      raw_json: { deliverables: ['产品规格书'] },
    });

    const { unregister, removedIds } = setupMockAttachments(db);
    const scoped = forProjectViewer(db as unknown as Database, { userId: '7', roles: ['rd_member'] });
    const actor = { userId: '7', role: '研发工程师', roles: ['rd_member'] };
    const ctx = { state: { currentUser: { id: '7' } } };

    const first = await saveNodeDeliverableContent(
      scoped,
      { projectId: 'PRJ-WEB', nodeKey: 'node_3_10', deliverableName: '产品规格书', contentMarkdown: '# 规格 v1' },
      actor,
      ctx,
    );
    expect(first.deliverable.attachments).toHaveLength(1);
    expect(first.deliverable.attachments![0].filename).toBe('产品规格书.md');
    const oldId = first.deliverable.attachments![0].id;

    const second = await saveNodeDeliverableContent(
      scoped,
      {
        projectId: 'PRJ-WEB',
        nodeKey: 'node_3_10',
        deliverableId: first.deliverable.id!,
        contentMarkdown: '# 规格 v2',
        expectedLockVersion: 1,
      },
      actor,
      ctx,
    );
    expect(second.deliverable.attachments).toHaveLength(1);
    expect(second.deliverable.attachments![0].id).not.toBe(oldId);
    expect(removedIds).toContain(oldId);

    const drawer = await loadNodeAgentDrawer(scoped, { projectId: 'PRJ-WEB', nodeKey: 'node_3_10' });
    expect(drawer.deliverables[0].attachments?.map((a) => a.filename)).toEqual(['产品规格书.md']);
    unregister();
  });

  it('fallback rule audits treat valid content_markdown as valid deliverable and never score 0', async () => {
    const db = createSchemaEnforcingMockDb();
    await db.getCollection('rd_node_deliverables').model.create({
      project_work_item_id: 'PRJ-MD',
      node_key: 'node_3_10',
      deliverable_name: '总设计方案说明书',
      artifact_kind: 'document',
      artifact_ref_id: 'draft:总设计方案说明书',
      status: 'submitted',
      content_markdown: '# 总设计方案\n\n核心指标满足目标。',
      last_verified_status: 'pending',
    });

    const nodeResult = await auditReviewNode(db as unknown as Database, 'PRJ-MD', 'node_3_10', false);
    expect(nodeResult.readinessScore).toBeGreaterThan(0);

    const delivDim = auditDeliverablesDimension(
      {
        numericId: 1,
        canonicalKey: 'id:1',
        projectCode: 'PRJ-MD',
        projectName: '声学项目',
        productCode: '',
        templateKey: '',
        source: 'native',
      },
      'TR2',
      STAGE_MAPPING.TR2,
      {
        state: 'ok',
        rows: [
          {
            id: 1,
            project_work_item_id: 'PRJ-MD',
            node_key: 'gate_tr2',
            deliverable_name: '总设计方案',
            artifact_kind: 'document',
            artifact_ref_id: 'draft:总设计方案',
            is_required: true,
            status: 'submitted',
            content_markdown: '# 总设计方案\n\n完整正文',
            last_verified_status: 'pending',
          },
        ],
        isEmptyTable: false,
      },
      {
        status: 'default_standard',
        deliverables: [
          {
            key: 'spec',
            stage: '总设计方案',
            name: '总设计方案',
            isRequired: true,
            suggestedArtifactKind: 'document',
            sortOrder: 1,
          },
        ],
      },
    );
    expect(delivDim.mandatoryMissingCount).toBe(0);
    expect(delivDim.dimension.passedCount).toBe(1);
  });

  it('prioritizes IPD Agent findings in Step 2, shows waiting hint when absent, and supports Step 1 preview/verify', async () => {
    const triggerAgentEvent = vi.fn().mockResolvedValue({
      ok: true,
      projectId: 'PRJ-816',
      nodeKey: 'node_3_10',
      eventType: 'review_requested',
      createdAt: '2026-12-22T00:00:00Z',
    });
    const saveDeliverableContent = vi.fn().mockResolvedValue({
      deliverable: {
        id: 11,
        projectId: 'PRJ-816',
        nodeKey: 'node_3_10',
        deliverableName: '总设计方案说明书',
        artifactKind: 'document',
        artifactRefId: 'draft:总设计方案说明书',
        isRequired: true,
        status: 'verified',
        contentMarkdown: '# 方案正文',
        artifactUrl: null,
        attachments: [{ id: '11111111-1111-4111-8111-111111111111', filename: '总设计方案说明书.md' }],
        aiDraftMeta: null,
        lockVersion: 2,
        lastVerifiedStatus: 'pass',
        updatedAt: '2026-12-22T00:00:00Z',
      },
      eventEmitted: false,
    });

    const apiWithAgentFindings: FormalReviewFlowApi = {
      loadAgentDrawer: vi.fn().mockResolvedValue({
        projectId: 'PRJ-816',
        nodeKey: 'node_3_10',
        nodeReadonly: false,
        deliverables: [
          {
            id: 11,
            projectId: 'PRJ-816',
            nodeKey: 'node_3_10',
            deliverableName: '总设计方案说明书',
            artifactKind: 'document',
            artifactRefId: 'draft:总设计方案说明书',
            isRequired: true,
            status: 'submitted',
            contentMarkdown: '# 方案正文\n\n关键参数表',
            artifactUrl: null,
            attachments: [{ id: '11111111-1111-4111-8111-111111111111', filename: '总设计方案说明书.md' }],
            aiDraftMeta: null,
            lockVersion: 1,
            lastVerifiedStatus: 'pending',
            updatedAt: '2026-12-22T00:00:00Z',
          },
        ],
        latestReviewFinding: {
          id: 99,
          projectId: 'PRJ-816',
          nodeKey: 'node_3_10',
          runId: 'agent-run-816',
          status: 'returned_for_fix',
          verdictSuggestion: 'veto_blocked',
          summaryMarkdown: '存在 1 项 P0 缺陷，建议整改后复审。',
          findings: [
            {
              severity: 'P0',
              deliverable_name: '总设计方案说明书',
              title: '缺少热设计裕量计算',
              remediation: '补充 85C 环境下的结温仿真结果',
            },
          ],
          createdBy: 'agent',
          createdAt: '2026-12-22T00:00:00Z',
        },
      }),
      saveDeliverableContent,
      triggerAgentEvent,
      listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
      loadEmployees: vi.fn().mockResolvedValue({ items: [], total: 0, source: 'directory' }),
      getFormalReview: vi.fn().mockRejectedValue(new Error('404')),
    };

    const { unmount } = render(
      <FormalReviewFlowPanel
        projectId="PRJ-816"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={1}
        criteria={[]}
        api={apiWithAgentFindings}
      />,
    );

    // Step 1: inline Markdown preview and verify pass
    fireEvent.click(await screen.findByTestId('step1-preview-11'));
    expect(screen.getByTestId('step1-preview-body-11').textContent).toContain('关键参数表');
    fireEvent.click(screen.getByTestId('step1-verify-pass-11'));
    await waitFor(() =>
      expect(saveDeliverableContent).toHaveBeenCalledWith(expect.objectContaining({ deliverableId: 11, status: 'verified' })),
    );

    // Step 2: prioritizes IPD Agent findings
    fireEvent.click(screen.getByTestId('step1-next-prereview'));
    expect((await screen.findByTestId('step2-agent-verdict')).textContent).toBe('退回');
    expect(screen.getByTestId('step2-agent-finding-0').textContent).toContain('P0');
    expect(screen.getByTestId('step2-agent-finding-0').textContent).toContain('总设计方案说明书');
    expect(screen.getByTestId('step2-agent-finding-0').textContent).toContain('补充 85C 环境下的结温仿真结果');
    unmount();

    // When IPD Agent has not written back yet, shows waiting state and triggers agent review event
    const apiWaiting: FormalReviewFlowApi = {
      ...apiWithAgentFindings,
      loadAgentDrawer: vi.fn().mockResolvedValue({
        projectId: 'PRJ-816',
        nodeKey: 'node_3_10',
        nodeReadonly: false,
        deliverables: [],
        latestReviewFinding: null,
      }),
    };
    render(
      <FormalReviewFlowPanel
        projectId="PRJ-816"
        nodeKey="node_3_10"
        nodeName="3.10 产品总设计方案评审"
        nodeStatus="in_progress"
        lockVersion={1}
        criteria={[]}
        api={apiWaiting}
      />,
    );
    fireEvent.click(await screen.findByTestId('step1-next-prereview'));
    expect((await screen.findByTestId('step2-waiting-agent')).textContent).toContain('等待 IPD 智能体预审回写');
    fireEvent.click(screen.getByTestId('step2-request-agent-prereview'));
    await waitFor(() =>
      expect(triggerAgentEvent).toHaveBeenCalledWith({
        projectId: 'PRJ-816',
        nodeKey: 'node_3_10',
        eventType: 'review_requested',
      }),
    );
  });

  it('hides duplicate NativeNodeDeliverablesCard on core review nodes in ProjectDetailNodeSheet and EditableNodeDrawer', async () => {
    const mockApi: FormalReviewFlowApi = {
      loadAgentDrawer: vi.fn().mockResolvedValue({
        projectId: 'PRJ-816',
        nodeKey: 'node_3_10',
        nodeReadonly: false,
        deliverables: [],
        latestReviewFinding: null,
      }),
      listPrereviewHistory: vi.fn().mockResolvedValue({ rows: [], total: 0, projects: [] }),
      loadEmployees: vi.fn().mockResolvedValue({ items: [], total: 0, source: 'directory' }),
      getFormalReview: vi.fn().mockRejectedValue(new Error('404')),
    };

    const { unmount } = render(
      <ProjectDetailNodeSheet
        open
        project={{
          id: 'PRJ-816',
          n: '声学项目',
          source: 'native',
          st: '开发',
          ln: '工业线',
          pm: '测试',
          dl: 0,
          pg: 50,
          nds: [],
        } as any}
        node={{
          k: 'node_3_10',
          n: '3.10 产品总设计方案评审',
          st: '计划',
          s: 'doing',
          dl: 0,
          ow: [],
          rl: 'PDT经理',
          dv: [],
          rf: 0,
          rc: 1,
        } as any}
        nodeDetail={{
          id: 1,
          projectWorkItemId: 'PRJ-816',
          projectName: '声学项目',
          source: 'native',
          nodeKey: 'node_3_10',
          code: 'TR2',
          name: '3.10 产品总设计方案评审',
          stageLabel: '计划',
          laneKey: 'pdt',
          nodeType: 'gate',
          status: 'in_progress',
          lockVersion: 1,
          isTailoredOut: false,
          deliverables: [],
          criteria: [],
          comments: [],
          auditLogs: [],
        } as any}
        isReadOnly={false}
        canEditNode
        agentApi={mockApi}
        onClose={vi.fn()}
      />,
    );

    await screen.findByTestId('formal-review-5step-panel');
    expect(screen.queryByTestId('native-node-deliverables-section')).toBeNull();
    unmount();

    render(
      <EditableNodeDrawer
        open
        node={{
          id: 1,
          projectWorkItemId: 'PRJ-816',
          projectName: '声学项目',
          source: 'native',
          nodeKey: 'node_3_10',
          code: 'TR2',
          name: '3.10 产品总设计方案评审',
          stageLabel: '计划',
          laneKey: 'pdt',
          nodeType: 'gate',
          status: 'in_progress',
          lockVersion: 1,
          isTailoredOut: false,
          deliverables: [],
          criteria: [],
          comments: [],
          auditLogs: [],
        } as any}
        api={mockApi}
        onClose={vi.fn()}
      />,
    );

    await screen.findByTestId('formal-review-5step-panel');
    expect(screen.queryByTestId('native-node-deliverables-section')).toBeNull();
  });
});
