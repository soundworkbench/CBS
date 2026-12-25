import type { Database } from '@nocobase/database';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import { attachmentBindings } from '../../workbench-shell/src/shared/server-registry';
import { createIpdEngineActions } from '../src/server/plugin-ipd-actions';
import { registerDeliverableDomain } from '../src/server/ipd/deliverable-attachments';
import {
  batchSubmitStageDeliverables,
  listProjectDocs,
  previewProjectDeliverable,
} from '../src/server/ipd/project-docs-service';
import {
  buildStageDeliverablesZip,
  sanitizeZipFilename,
  sanitizeZipSegment,
} from '../src/server/ipd/stage-docs-zip';
import { forProjectViewer } from '../src/server/project-scope';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const ATT_PDF_ID = '00000000-0000-4000-8000-000000000101';
const ATT_HTML_ID = '00000000-0000-4000-8000-000000000102';
const ATT_SVG_ID = '00000000-0000-4000-8000-000000000103';
const ATT_CSV_ID = '00000000-0000-4000-8000-000000000104';
const ATT_TRAVERSAL_ID = '00000000-0000-4000-8000-000000000105';
const ATT_DUP_ID = '00000000-0000-4000-8000-000000000106';

async function setup() {
  const db = createSchemaEnforcingMockDb();
  db.collection({
    name: 'sw_attachments',
    fields: [
      'id', 'domain', 'entity_type', 'entity_id', 'visibility', 'filename',
      'mime_type', 'size_bytes', 'deleted_at', 'created_at',
    ].map((name) => ({ name, type: 'string' })),
  });
  db.collection({
    name: 'rolesUsers',
    fields: [{ name: 'userId', type: 'bigInt' }, { name: 'roleName', type: 'string' }],
  });

  const model = (name: string) => db.getCollection(name).model;
  await model('rolesUsers').create({ userId: 7, roleName: 'rd_member' });
  await model('rolesUsers').create({ userId: 8, roleName: 'rd_member' });
  await model('rolesUsers').create({ userId: 9, roleName: 'rd_viewer' });

  for (const [id, member] of [['PRJ-1', '7'], ['PRJ-2', '8']] as const) {
    await model('rd_projects').create({
      work_item_id: id,
      name: '声学项目-' + id,
      template_key: 'flow-a',
      source: 'native',
      stage: '概念',
      status: 'open',
      project_members: [{ userId: member }, { userId: '9' }],
    });
    await model('rd_workflow_nodes').create({
      project_work_item_id: id,
      node_key: 'node_1_1',
      code: '1.1',
      name: '立项任务书',
      stage_key: 'charter',
      stage_label: '立项',
      owner_role: '项目经理',
      status: 'in_progress',
      raw_json: { deliverables: ['立项任务书', '市场调研报告'] },
    });
    await model('rd_workflow_nodes').create({
      project_work_item_id: id,
      node_key: 'node_2_1',
      code: '2.1',
      name: '概念方案设计',
      stage_key: 'concept',
      stage_label: '概念',
      owner_role: '系统工程师',
      status: 'in_progress',
      raw_json: { deliverables: ['系统架构方案', '关键物料评估'] },
    });
  }

  const fileStore = new Map<string, { filename: string; mimeType: string; content: Uint8Array }>();
  const resourceManager = {};
  const bindings = attachmentBindings({ resourceManager });
  bindings.service = {
    register: vi.fn(),
    list: vi.fn(),
    thumbnail: vi.fn(),
    delete: vi.fn(),
    get: vi.fn(async (_ctx, { id }) => {
      const stored = fileStore.get(id);
      if (!stored) throw new Error('missing file');
      return {
        record: {
          id,
          domain: 'rd_deliverables',
          entityType: 'node_deliverable',
          entityId: '1',
          filename: stored.filename,
          mimeType: stored.mimeType,
          sizeBytes: stored.content.byteLength,
          sha256: '0'.repeat(64),
          thumbnailStatus: 'unsupported' as const,
          encryptedFlag: false,
          visibility: 'domain' as const,
          uploadedBy: '7',
          createdAt: '2026-12-20T00:00:00.000Z',
        },
        content: stored.content,
      };
    }),
  };
  const unregister = registerDeliverableDomain(resourceManager, db as unknown as Database);

  async function addAttachment(
    entityId: string | number,
    id: string,
    filename: string,
    mimeType: string,
    content: Uint8Array,
  ) {
    fileStore.set(id, { filename, mimeType, content });
    await model('sw_attachments').create({
      id,
      domain: 'rd_deliverables',
      entity_type: 'node_deliverable',
      entity_id: String(entityId),
      visibility: 'domain',
      filename,
      mime_type: mimeType,
      size_bytes: content.byteLength,
      deleted_at: null,
      created_at: new Date('2026-12-20T10:00:00.000Z'),
    });
  }

  return {
    db: db as unknown as Database,
    rawDb: db,
    model,
    rows: (table: string) => db._tables.get(table) ?? [],
    addAttachment,
    unregister,
  };
}

describe('IPD Project Docs Center, Preview, Batch Submit & Stage ZIP', () => {
  it('aggregates project docs with zero N+1, filters, includeContent caps, byNodeSummary and ProjectScope', async () => {
    const { db, model, addAttachment, unregister } = await setup();
    try {
      const d1 = await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_1_1',
        deliverable_name: '立项任务书',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:立项任务书',
        content_markdown: '# 立项目标\n' + 'A'.repeat(60_000),
        artifact_url: 'https://example.com/charter',
        status: 'draft',
        bound_by_user_id: '7',
        bound_by_role: '项目经理',
        lock_version: 1,
        active_attachment_ids: [ATT_PDF_ID],
      });
      await addAttachment(d1.toJSON().id, ATT_PDF_ID, 'charter.pdf', 'application/pdf', Buffer.from('%PDF-1.4'));

      await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_2_1',
        deliverable_name: '系统架构方案',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:系统架构方案',
        content_markdown: '## 功放架构设计',
        status: 'submitted',
        bound_by_user_id: '7',
        bound_by_role: '系统工程师',
        lock_version: 2,
      });

      const scoped7 = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
      const findAllSpy = vi.spyOn(db.getCollection('sw_attachments')!.model, 'findAll');

      const all = await listProjectDocs(scoped7, { projectId: 'PRJ-1', includeContent: true });
      expect(findAllSpy).toHaveBeenCalledTimes(1); // single bulk attachment query, zero N+1
      expect(all.project.projectId).toBe('PRJ-1');
      expect(all.stages).toHaveLength(2);
      expect(all.total).toBe(4); // 2 saved + 2 template pending slots
      expect(all.byNodeSummary['node_1_1']).toMatchObject({
        uploadedCount: 1,
        totalCount: 2,
        primaryDoc: { deliverableName: '立项任务书', hasContent: true, attachmentCount: 1 },
      });

      const doc1 = all.items.find((i) => i.deliverableName === '立项任务书')!;
      expect(doc1.hasContent).toBe(true);
      expect(doc1.contentTruncated).toBe(true);
      expect(doc1.contentMarkdown?.length).toBe(50_000);
      expect(doc1.attachments).toHaveLength(1);
      expect(doc1.attachments[0]).toMatchObject({
        id: ATT_PDF_ID,
        filename: 'charter.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 8,
        downloadUrl: `/api/workbenchShell:attachmentsGet?id=${ATT_PDF_ID}`,
      });
      expect(doc1.attachments[0].previewUrl).toContain('ipdDeliverablePreview');

      // Stage + onlyUploaded + keyword filters
      const filtered = await listProjectDocs(scoped7, {
        projectId: 'PRJ-1',
        stage: '概念',
        onlyUploaded: true,
        q: '架构',
      });
      expect(filtered.total).toBe(1);
      expect(filtered.items[0].deliverableName).toBe('系统架构方案');
      expect(filtered.items[0].contentMarkdown).toBeUndefined();

      // ProjectScope isolation
      await expect(listProjectDocs(scoped7, { projectId: 'PRJ-2' })).rejects.toMatchObject({ status: 403 });
    } finally {
      unregister();
    }
  });

  it('serves safe inline preview for markdown/csv/pdf and forces attachment for html/svg XSS payloads', async () => {
    const { db, model, addAttachment, unregister } = await setup();
    try {
      const d1 = await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_1_1',
        deliverable_name: '立项任务书',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:立项任务书',
        content_markdown: '# Hello Markdown',
        status: 'draft',
        lock_version: 1,
        active_attachment_ids: [ATT_PDF_ID, ATT_HTML_ID, ATT_SVG_ID, ATT_CSV_ID],
      });
      const delivId = d1.toJSON().id;
      await addAttachment(delivId, ATT_PDF_ID, 'spec.pdf', 'application/pdf', Buffer.from('%PDF-1.7'));
      await addAttachment(delivId, ATT_HTML_ID, 'evil.html', 'text/html', Buffer.from('<script>alert(1)</script>'));
      await addAttachment(delivId, ATT_SVG_ID, 'vector.svg', 'image/svg+xml', Buffer.from('<svg onload=alert(1)/>'));
      await addAttachment(delivId, ATT_CSV_ID, 'bom.csv', 'text/csv', Buffer.from('a,b\n1,2'));

      const scoped7 = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
      const ctx = { state: { currentUser: { id: 7 } } };

      // 1. Markdown content preview
      const mdPreview = await previewProjectDeliverable(scoped7, { projectId: 'PRJ-1', deliverableId: delivId }, ctx);
      expect(mdPreview.disposition).toBe('inline');
      expect(mdPreview.contentType).toBe('text/markdown; charset=utf-8');
      expect(mdPreview.body.toString('utf8')).toBe('# Hello Markdown');

      // 2. CSV attachment inline UTF-8
      const csvPreview = await previewProjectDeliverable(
        scoped7,
        { projectId: 'PRJ-1', deliverableId: delivId, attachmentId: ATT_CSV_ID },
        ctx,
      );
      expect(csvPreview.disposition).toBe('inline');
      expect(csvPreview.contentType).toBe('text/csv; charset=utf-8');

      // 3. PDF attachment inline
      const pdfPreview = await previewProjectDeliverable(
        scoped7,
        { projectId: 'PRJ-1', deliverableId: delivId, attachmentId: ATT_PDF_ID },
        ctx,
      );
      expect(pdfPreview.disposition).toBe('inline');
      expect(pdfPreview.contentType).toBe('application/pdf');
      expect(pdfPreview.sandboxCsp).toBe(true);

      // 4. HTML & SVG attachments MUST NEVER be inline (stored XSS defense)
      for (const dangerousId of [ATT_HTML_ID, ATT_SVG_ID]) {
        const res = await previewProjectDeliverable(
          scoped7,
          { projectId: 'PRJ-1', deliverableId: delivId, attachmentId: dangerousId },
          ctx,
        );
        expect(res.disposition).toBe('attachment');
        expect(res.contentType).toBe('application/octet-stream');
        expect(res.sandboxCsp).toBe(true);
      }

      // 5. Action handler sets nosniff + Content-Disposition headers
      const actions = createIpdEngineActions(scoped7);
      const mockCtx: any = {
        db: scoped7,
        state: { currentUser: { id: 7 } },
        request: { method: 'GET', query: { projectId: 'PRJ-1', deliverableId: String(delivId), attachmentId: ATT_PDF_ID } },
        query: { projectId: 'PRJ-1', deliverableId: String(delivId), attachmentId: ATT_PDF_ID },
        action: { params: {} },
        headers: {},
        responseHeaders: {},
        status: 200,
        body: null,
      };
      await actions.ipdDeliverablePreview(mockCtx, async () => {});
      expect(mockCtx.status).toBe(200);
      expect(mockCtx.withoutDataWrapping).toBe(true);
      expect(mockCtx.responseHeaders['X-Content-Type-Options']).toBe('nosniff');
      expect(mockCtx.responseHeaders['Content-Disposition']).toContain('inline;');
      expect(mockCtx.responseHeaders['Content-Type']).toBe('application/pdf');

      // 6. Foreign project denied
      await expect(
        previewProjectDeliverable(scoped7, { projectId: 'PRJ-2', deliverableId: delivId }, ctx),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      unregister();
    }
  });

  it('batch-submits eligible stage deliverables, skips empty/submitted, enforces upstream review 409 and write ACL', async () => {
    const { db, model, rows, unregister } = await setup();
    try {
      const dDraft = await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_1_1',
        deliverable_name: '立项任务书',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:立项任务书',
        content_markdown: '# 完整内容',
        status: 'draft',
        lock_version: 1,
      });
      const dEmpty = await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_1_1',
        deliverable_name: '市场调研报告',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:市场调研报告',
        content_markdown: '',
        status: 'pending',
        lock_version: 1,
      });
      const dAlready = await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_1_1',
        deliverable_name: '立项预算表',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:立项预算表',
        content_markdown: '预算已提交',
        status: 'submitted',
        lock_version: 2,
      });
      const dStage2 = await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_2_1',
        deliverable_name: '系统架构方案',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:系统架构方案',
        content_markdown: '# 架构方案',
        status: 'returned',
        lock_version: 1,
      });

      const scoped7 = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
      const scopedViewer = forProjectViewer(db, { userId: '9', roles: ['rd_viewer'] });
      const actor = { userId: '7', role: '项目经理' };

      // Viewer cannot batch submit
      await expect(
        batchSubmitStageDeliverables(scopedViewer, { projectId: 'PRJ-1', stage: '立项' }, { userId: '9', role: 'rd_viewer' }),
      ).rejects.toMatchObject({ status: 403 });

      // Stage 1 batch submit succeeds for dDraft, skips dEmpty & dAlready
      const res1 = await batchSubmitStageDeliverables(scoped7, { projectId: 'PRJ-1', stage: 'charter' }, actor);
      expect(res1.submittedIds).toEqual([dDraft.toJSON().id]);
      expect(res1.eventsEmitted).toBe(1);
      expect(res1.skipped).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ deliverableId: dEmpty.toJSON().id, reason: 'empty_content' }),
          expect.objectContaining({ deliverableId: dAlready.toJSON().id, reason: 'already_submitted' }),
        ]),
      );
      expect(rows('rd_ipd_agent_events')).toHaveLength(1);
      expect(rows('rd_ipd_agent_events')[0]).toMatchObject({
        project_id: 'PRJ-1',
        node_key: 'node_1_1',
        event_type: 'deliverable_submitted',
      });

      await model('rd_workflow_nodes').create({
        project_work_item_id: 'PRJ-1', node_key: 'node_1_13', node_type: 'gate', status: 'in_progress',
      });
      // Stage 2 batch submit blocked by missing upstream formal review (node_1_13) -> 409
      await expect(
        batchSubmitStageDeliverables(scoped7, { projectId: 'PRJ-1', stage: 'concept' }, actor),
      ).rejects.toMatchObject({ status: 409, code: 'UPSTREAM_REVIEW_REQUIRED' });
      expect(rows('rd_ipd_agent_events')).toHaveLength(1);

      // Once node_1_13 passes formal review, Stage 2 batch submit by deliverableIds succeeds
      await model('rd_ipd_formal_review_rounds').create({
        project_id: 'PRJ-1',
        node_key: 'node_1_13',
        round_no: 1,
        status: 'passed',
      });
      const res2 = await batchSubmitStageDeliverables(
        scoped7,
        { projectId: 'PRJ-1', deliverableIds: [dStage2.toJSON().id] },
        actor,
      );
      expect(res2.submittedIds).toEqual([dStage2.toJSON().id]);
      expect(rows('rd_ipd_agent_events')).toHaveLength(2);
    } finally {
      unregister();
    }
  });

  it('packages stage deliverables into a valid ZIP, sanitizes traversal/duplicates and enforces 100MB cap', async () => {
    const { db, model, addAttachment, unregister } = await setup();
    try {
      const d1 = await model('rd_node_deliverables').create({
        project_work_item_id: 'PRJ-1',
        node_key: 'node_1_1',
        deliverable_name: '../立项/任务书',
        artifact_kind: 'document',
        artifact_ref_id: 'mcp-draft:立项任务书',
        content_markdown: '# 立项正文内容',
        status: 'submitted',
        lock_version: 1,
        active_attachment_ids: [ATT_TRAVERSAL_ID, ATT_DUP_ID],
      });
      const delivId = d1.toJSON().id;
      await addAttachment(delivId, ATT_TRAVERSAL_ID, '../../etc/report.pdf', 'application/pdf', Buffer.from('%PDF-A'));
      await addAttachment(delivId, ATT_DUP_ID, 'report.pdf', 'application/pdf', Buffer.from('%PDF-B'));

      const scoped7 = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
      const ctx = { state: { currentUser: { id: 7 } } };

      const zipRes = await buildStageDeliverablesZip(scoped7, { projectId: 'PRJ-1', stage: '立项' }, ctx);
      expect(zipRes.fileCount).toBe(3);
      expect(zipRes.filename).toMatch(/\.zip$/);

      const loaded = await JSZip.loadAsync(zipRes.buffer);
      const entryNames = Object.keys(loaded.files);
      expect(entryNames).toHaveLength(3);
      for (const name of entryNames) {
        expect(name).not.toContain('..');
        expect(name.startsWith('/')).toBe(false);
      }
      // Both PDFs preserved without overwriting each other
      const pdfEntries = entryNames.filter((n) => n.endsWith('.pdf'));
      expect(pdfEntries).toHaveLength(2);
      const mdEntry = entryNames.find((n) => n.endsWith('.md'))!;
      expect(await loaded.file(mdEntry)!.async('string')).toBe('# 立项正文内容');

      // Size cap enforcement (pass tiny limit to test 413 without allocating 100MB in test)
      await expect(
        buildStageDeliverablesZip(scoped7, { projectId: 'PRJ-1', stage: '立项' }, ctx, 10),
      ).rejects.toMatchObject({ status: 413, code: 'ZIP_SIZE_LIMIT_EXCEEDED' });

      // Sanitizer unit assertions
      expect(sanitizeZipSegment('../../secret/file')).not.toContain('..');
      expect(sanitizeZipFilename('..\\..\\evil\\doc.pdf')).toBe('doc.pdf');

      // Foreign project denied
      await expect(
        buildStageDeliverablesZip(scoped7, { projectId: 'PRJ-2', stage: '立项' }, ctx),
      ).rejects.toMatchObject({ status: 403 });
    } finally {
      unregister();
    }
  });
});
