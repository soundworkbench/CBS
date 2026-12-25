import { attachmentBindings } from '../../workbench-shell/src/shared/server-registry';
import { randomUUID } from 'node:crypto';
import { MAX_ATTACHMENT_BYTES, upload } from '../../workbench-shell/src/shared/attachments';
import { previewProjectDeliverable } from '../src/server/ipd/project-docs-actions-service';
import { fileInput, fileDetailsByDeliverable, registerDeliverableDomain } from '../src/server/ipd/deliverable-attachments';
import { loadIpdProjectDetail } from '../src/server/ipd/ipd-project-queries';
import { snapshotDeliverables } from '../src/server/ipd/node-deliverables';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { forProjectViewer } from '../src/server/project-scope';
import {
  loadNodeAgentDrawer,
  saveNodeDeliverableContent,
  triggerNodeAgentEvent,
} from '../src/server/ipd/node-agent-drawer-service';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));

async function setupDb() {
  const db = createSchemaEnforcingMockDb();
  const model = (name: string) => db.getCollection(name).model;

  for (const project of [
    { work_item_id: 'PRJ-A', name: '项目A', source: 'native', member: '7' },
    { work_item_id: 'PRJ-B', name: '项目B', source: 'native', member: '8' },
    { work_item_id: 'PRJ-RO', name: '飞书只读项目', source: 'meegle', member: '7' },
  ]) {
    await model('rd_projects').create({
      work_item_id: project.work_item_id,
      name: project.name,
      template_key: 'flow-a',
      source: project.source,
      status: 'open',
      project_members: [{ userId: project.member }],
    });
    await model('rd_workflow_nodes').create({
      project_work_item_id: project.work_item_id,
      node_key: 'node_tr1',
      name: 'TR1 评审',
      status: 'in_progress',
      source: project.source,
      raw_json: { deliverables: ['技术规格书', '风险评估表'] },
    });
  }

  return {
    db: db as unknown as Database,
    rawDb: db,
    model,
    rows: (table: string) => db._tables.get(table) ?? [],
  };
}

describe('IPD Node Agent Drawer Service', () => {
  it('loads deliverables with content_markdown/artifact_url/status/ai_draft_meta/lock_version and latest review finding', async () => {
    const { db, model } = await setupDb();
    await model('rd_node_deliverables').create({
      project_work_item_id: 'PRJ-A',
      node_key: 'node_tr1',
      deliverable_name: '技术规格书',
      artifact_kind: 'document',
      artifact_ref_id: 'draft:技术规格书',
      content_markdown: '# 技术规格\n\n- 声压级 >= 110 dB',
      artifact_url: 'https://example.com/spec-v1',
      status: 'draft',
      ai_draft_meta: { generatedBy: 'agent', model: 'draft-v1' },
      lock_version: 2,
    });
    await model('rd_ipd_review_findings').create({
      project_id: 'PRJ-A',
      node_key: 'node_tr1',
      run_id: 'run-1',
      verdict_suggestion: 'conditional_pass',
      summary_markdown: '首轮摘要',
      findings_json: [{ title: '旧项', severity: 'S2', domain: '结构' }],
      created_by: 'agent-1',
      created_at: new Date('2026-12-01T10:00:00Z'),
    });
    await model('rd_ipd_review_findings').create({
      project_id: 'PRJ-A',
      node_key: 'node_tr1',
      run_id: 'run-2',
      verdict_suggestion: 'veto_blocked',
      summary_markdown: '## 红队总结\n存在关键否决项',
      findings_json: [
        {
          title: '高温老化裕量不足',
          severity: 'S0',
          domain: '硬件',
          quantitative_evidence: '85C 实测漂移 4.2 dB > 2 dB 门限',
          remediation: '更换车规级电容并补测 72h',
        },
      ],
      created_by: 'agent-2',
      created_at: new Date('2026-12-02T10:00:00Z'),
    });

    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
    const res = await loadNodeAgentDrawer(scoped, { projectId: 'PRJ-A', nodeKey: 'node_tr1' });

    expect(res.nodeReadonly).toBe(false);
    expect(res.deliverables).toHaveLength(2);
    expect(res.deliverables[0]).toMatchObject({
      deliverableName: '技术规格书',
      contentMarkdown: '# 技术规格\n\n- 声压级 >= 110 dB',
      artifactUrl: 'https://example.com/spec-v1',
      status: 'draft',
      aiDraftMeta: { generatedBy: 'agent', model: 'draft-v1' },
      lockVersion: 2,
    });
    expect(res.deliverables[1]).toMatchObject({
      id: null,
      deliverableName: '风险评估表',
      status: 'pending',
      lockVersion: 0,
    });
    expect(res.latestReviewFinding).toMatchObject({
      runId: 'run-2',
      verdictSuggestion: 'veto_blocked',
      summaryMarkdown: '## 红队总结\n存在关键否决项',
    });
    expect(res.latestReviewFinding?.findings).toHaveLength(1);
  });

  it('saves deliverable markdown with optimistic locking and emits deliverable_submitted event on submitted status', async () => {
    const { db, rows } = await setupDb();
    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
    const actor = { userId: '7', role: '研发工程师' };

    const created = await saveNodeDeliverableContent(
      scoped,
      {
        projectId: 'PRJ-A',
        nodeKey: 'node_tr1',
        deliverableName: '风险评估表',
        contentMarkdown: '## 风险清单\n- 供应链周期',
        artifactUrl: 'https://example.com/risk',
        status: 'draft',
      },
      actor,
    );
    expect(created.deliverable.lockVersion).toBe(1);
    expect(created.deliverable.status).toBe('draft');
    expect(created.eventEmitted).toBe(false);
    expect(rows('rd_ipd_agent_events')).toHaveLength(0);

    const submitted = await saveNodeDeliverableContent(
      scoped,
      {
        projectId: 'PRJ-A',
        nodeKey: 'node_tr1',
        deliverableId: created.deliverable.id!,
        contentMarkdown: '## 风险清单（终稿）\n- 已备双源',
        status: 'submitted',
        expectedLockVersion: 1,
      },
      actor,
    );
    expect(submitted.deliverable.lockVersion).toBe(2);
    expect(submitted.deliverable.status).toBe('submitted');
    expect(submitted.eventEmitted).toBe(true);
    expect(rows('rd_ipd_agent_events')).toHaveLength(1);
    expect(rows('rd_ipd_agent_events')[0]).toMatchObject({
      project_id: 'PRJ-A',
      node_key: 'node_tr1',
      event_type: 'deliverable_submitted',
    });

    await expect(
      saveNodeDeliverableContent(
        scoped,
        {
          projectId: 'PRJ-A',
          nodeKey: 'node_tr1',
          deliverableId: created.deliverable.id!,
          contentMarkdown: 'stale write',
          expectedLockVersion: 1,
        },
        actor,
      ),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', status: 409 });
  });

  it('writes draft_requested and review_requested events and enforces actor/readonly/ProjectScope boundaries', async () => {
    const { db, rows } = await setupDb();
    const scopedMemberA = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
    const scopedOutsider = forProjectViewer(db, { userId: '99', roles: ['rd_member'] });

    const draftEvt = await triggerNodeAgentEvent(
      scopedMemberA,
      { projectId: 'PRJ-A', nodeKey: 'node_tr1', eventType: 'draft_requested' },
      { userId: '7', role: '研发工程师' },
    );
    const reviewEvt = await triggerNodeAgentEvent(
      scopedMemberA,
      { projectId: 'PRJ-A', nodeKey: 'node_tr1', eventType: 'review_requested' },
      { userId: '7', role: '研发工程师' },
    );
    expect(draftEvt.ok).toBe(true);
    expect(reviewEvt.ok).toBe(true);
    expect(rows('rd_ipd_agent_events').map((r) => r.event_type)).toEqual([
      'draft_requested',
      'review_requested',
    ]);

    // Unauthenticated actor (missing userId) rejected
    await expect(
      triggerNodeAgentEvent(
        scopedMemberA,
        { projectId: 'PRJ-A', nodeKey: 'node_tr1', eventType: 'review_requested' },
        { userId: '', role: '研发工程师' },
      ),
    ).rejects.toMatchObject({ code: 'UNAUTHENTICATED', status: 401 });

    // Readonly meegle project rejected on write
    await expect(
      triggerNodeAgentEvent(
        scopedMemberA,
        { projectId: 'PRJ-RO', nodeKey: 'node_tr1', eventType: 'draft_requested' },
        { userId: '7', role: '研发工程师' },
      ),
    ).rejects.toMatchObject({ code: 'NODE_READONLY', status: 409 });

    // Unsafe URL rejected
    await expect(
      saveNodeDeliverableContent(
        scopedMemberA,
        {
          projectId: 'PRJ-A',
          nodeKey: 'node_tr1',
          deliverableName: '技术规格书',
          artifactUrl: 'javascript:alert(1)',
        },
        { userId: '7', role: '研发工程师' },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_INPUT', status: 400 });

    // Outsider blocked by ProjectScope on read, save, and trigger
    await expect(
      loadNodeAgentDrawer(scopedOutsider, { projectId: 'PRJ-A', nodeKey: 'node_tr1' }),
    ).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN', status: 403 });
    await expect(
      saveNodeDeliverableContent(
        scopedOutsider,
        { projectId: 'PRJ-A', nodeKey: 'node_tr1', deliverableName: '技术规格书', contentMarkdown: 'x' },
        { userId: '99', role: '研发工程师' },
      ),
    ).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN', status: 403 });
    await expect(
      triggerNodeAgentEvent(
        scopedOutsider,
        { projectId: 'PRJ-A', nodeKey: 'node_tr1', eventType: 'review_requested' },
        { userId: '99', role: '研发工程师' },
      ),
    ).rejects.toMatchObject({ code: 'PROJECT_FORBIDDEN', status: 403 });
  });
});

describe('preset deliverable verification', () => {
  const actor = { userId: '7', role: '研发工程师' };
  const query = { projectId: 'PRJ-A', nodeKey: 'node_tr1' };
  const deliverableName = '技术规格书';

  it('denies a read-only member even when the project is in scope', async () => {
    const { db, rows } = await setupDb();
    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_viewer'] });
    expect((await loadNodeAgentDrawer(scoped, query)).nodeReadonly).toBe(true);
    await expect(saveNodeDeliverableContent(scoped, { ...query, deliverableName, status: 'verified' }, actor))
      .rejects.toMatchObject({ status: 403 });
    expect(rows('rd_node_deliverables')).toHaveLength(0);
  });

  it('updates one required record and both status fields without overwriting content', async () => {
    const { db, rows } = await setupDb();
    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
    const detail = async () => (await loadIpdProjectDetail(scoped, query.projectId)).nodes[0];
    expect(await detail()).toMatchObject({ progressDone: 0, progressTotal: 2 });
    let { deliverable } = await saveNodeDeliverableContent(scoped, {
      ...query, deliverableName, contentMarkdown: '正文', status: 'verified',
    }, actor);
    expect(deliverable.lastVerifiedStatus).toBe('pass');
    const verified = await detail();
    expect(verified).toMatchObject({ progressDone: 1, progressTotal: 2 });
    expect(snapshotDeliverables(verified.deliverables, [])[0]).toMatchObject({ lastVerifiedStatus: 'pass', f: [] });
    for (const [status, lastVerifiedStatus] of [
      ['blocked', 'fail'], ['draft', 'pending'], ['verified', 'pass'], ['submitted', 'pending'],
    ]) {
      const updated = await saveNodeDeliverableContent(scoped, {
        ...query, deliverableId: deliverable.id, expectedLockVersion: deliverable.lockVersion, status,
      }, actor);
      deliverable = updated.deliverable;
      expect(deliverable).toMatchObject({ status, lastVerifiedStatus, contentMarkdown: '正文' });
      expect(rows('rd_node_deliverables')).toMatchObject([{ status, last_verified_status: lastVerifiedStatus }]);
      expect(await detail()).toMatchObject({ progressDone: status === 'verified' ? 1 : 0, progressTotal: 2,
        deliverables: [expect.objectContaining({ lastVerifiedStatus }), expect.anything()] });
    }
  });

  it('checks the 200 MB decoded boundary even where base64 lengths coincide', () => {
    const filename = 'large.stp';
    const prefix = 'A'.repeat(4 * Math.ceil(209715200 / 3) - 1);
    expect(fileInput.safeParse({ filename, contentBase64: prefix + '=' }).success).toBe(true);
    expect(fileInput.safeParse({ filename, contentBase64: prefix + 'A' }).success).toBe(false);
  });

  it('round-trips one large STEP via bounded objects, protects parts and compensates a failed replacement', async () => {
    const { db, rawDb, rows } = await setupDb();
    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db);
    const bindings = attachmentBindings(app);
    const policy = bindings.domains.get('rd_deliverables')!;
    const ctx = { state: { currentUser: { id: '7' } } };
    const viewer = { source: 'session' as const, roles: ['rd_member'], userId: '7' };
    const files = rawDb.collection({ name: 'sw_attachments', fields:
      ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'size_bytes', 'mime_type', 'deleted_at', 'created_at']
        .map(name => ({ name, type: 'string' })) }).model;
    const store = new Map<string, any>();
    let failLast = false;
    bindings.service = {
      async register(_, input) {
        upload.parse(input);
        const id = randomUUID();
        const data = Buffer.from(input.contentBase64, 'base64');
        expect(data.length).toBeLessThanOrEqual(MAX_ATTACHMENT_BYTES);
        expect(await policy.canAccess({ ...viewer, action: 'register' }, input)).toBe(true);
        if (failLast && data.length < MAX_ATTACHMENT_BYTES) throw new Error('write interrupted');
        const record = { ...input, id, sizeBytes: data.length };
        await files.create({ id, filename: input.filename, entity_id: input.entityId, entity_type: input.entityType,
          domain: input.domain, visibility: input.visibility, mime_type: input.mimeType, size_bytes: data.length, deleted_at: null });
        store.set(id, { content: data, record });
        return store.get(id).record;
      },
      async get(_, { id }) {
        expect(await policy.canAccess({ ...viewer, action: 'get' }, store.get(id).record)).toBe(true);
        return store.get(id);
      },
      async delete(_, { id }) {
        expect(await policy.canAccess({ ...viewer, action: 'delete' }, store.get(id).record)).toBe(true);
        store.delete(id);
        await files.destroy({ where: { id } });
        return { id };
      },
      list: vi.fn(), thumbnail: vi.fn(),
    };
    const data = Buffer.alloc(2 * MAX_ATTACHMENT_BYTES + 17, 32);
    data.write('ISO-10303-21;\nHEADER;');
    data.write('END-ISO-10303-21;', data.length - 17);
    const file = { filename: 'model.step', contentBase64: data.toString('base64') };
    try {
      const saved = await saveNodeDeliverableContent(scoped, { ...query, deliverableName, file }, actor, ctx);
      const deliverableId = saved.deliverable.id!;
      const attachmentId = saved.deliverable.attachments![0].id;
      const details = await fileDetailsByDeliverable(scoped, rows('rd_node_deliverables'));
      expect(details.get(String(deliverableId))).toMatchObject([{ id: attachmentId, filename: file.filename, sizeBytes: data.length }]);
      expect(store.size).toBe(3);
      for (const { record } of store.values()) {
        expect(await policy.canAccess({ ...viewer, action: 'get' }, record)).toBe(false);
      }
      const read = () => previewProjectDeliverable(scoped, { projectId: query.projectId, deliverableId, attachmentId, download: true }, ctx);
      expect((await read()).body.equals(data)).toBe(true);
      failLast = true;
      await expect(saveNodeDeliverableContent(scoped, { ...query, deliverableId, expectedLockVersion: 1, file }, actor, ctx))
        .rejects.toThrow('write interrupted');
      expect(store.size).toBe(3);
      expect((await read()).body.equals(data)).toBe(true);
      store.get(attachmentId).content[0] ^= 1;
      await expect(read()).rejects.toMatchObject({ code: 'INVALID_ATTACHMENT' });
    } finally { unregister(); }
  });

  it('associates shared files with one preset id across revisions, guards downloads and rejects stale uploads', async () => {
    const { db, rows } = await setupDb();
    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db);
    const bindings = attachmentBindings(app);
    const policy = bindings.domains.get('rd_deliverables')!;
    const ctx = { state: { currentUser: { id: '7' } } };
    const viewer = { source: 'session' as const, roles: ['rd_member'], userId: '7' };
    const files = db.collection({ name: 'sw_attachments', fields:
      ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at']
        .map(name => ({ name, type: 'string' })) });
    const register = vi.fn(async (_ctx, input) => {
      expect(await policy.canAccess({ ...viewer, action: 'register' }, input)).toBe(true);
      const id = 'file-' + input.filename;
      await files.model.create({ id, filename: input.filename, entity_type: input.entityType, entity_id: input.entityId,
        domain: input.domain, visibility: input.visibility, deleted_at: null });
      return { ...input, id };
    });
    bindings.service = { register, delete: vi.fn(), list: vi.fn(), thumbnail: vi.fn(), get: vi.fn() };
    const file = { filename: '不同名称.pdf', contentBase64: 'JVBERi0x' };
    const first = await saveNodeDeliverableContent(scoped, { ...query, deliverableName, file }, actor, ctx);
    const deliverableId = first.deliverable.id;
    const scope = { domain: 'rd_deliverables', entityType: 'node_deliverable', entityId: String(deliverableId) };
    expect(register).toHaveBeenCalledWith(ctx, { ...scope, ...file, visibility: 'domain', mimeType: 'application/pdf' });
    expect(await policy.canAccess({ ...viewer, action: 'register' }, scope)).toBe(false);
    expect(await policy.canAccess({ ...viewer, action: 'get' }, scope)).toBe(true);
    await expect(policy.canAccess({ ...viewer, userId: '8', action: 'get' }, scope)).rejects.toMatchObject({ status: 403 });
    const edit = { ...query, deliverableId, expectedLockVersion: 1,
      file: { filename: '新版本.md', contentBase64: 'dGVzdA==' } };
    await saveNodeDeliverableContent(scoped, edit, actor, ctx);
    await expect(saveNodeDeliverableContent(scoped, edit, actor, ctx)).rejects.toMatchObject({ status: 409 });
    await expect(saveNodeDeliverableContent(scoped, { ...edit, expectedLockVersion: 2,
      file: { ...file, filename: 'invalid.exe' } }, actor, ctx)).rejects.toMatchObject({ status: 400 });
    expect(register).toHaveBeenCalledTimes(2);
    expect(rows('rd_node_deliverables')).toHaveLength(1);
    const drawer = await loadNodeAgentDrawer(scoped, query);
    expect(drawer.deliverables).toHaveLength(2);
    expect(drawer.deliverables[0]).toMatchObject({ id: deliverableId, deliverableName, contentMarkdown: 'test',
      lockVersion: 2, status: 'draft', lastVerifiedStatus: 'pending' });
    expect(drawer.deliverables[0].attachments?.map(item => item.filename).sort()).toEqual(['不同名称.pdf', '新版本.md']);
    unregister();
  });

  it('sets status=submitted and emits deliverable_submitted event on file upload submit (including .csv)', async () => {
    const { db, rows } = await setupDb();
    const scoped = forProjectViewer(db, { userId: '7', roles: ['rd_member'] });
    const app = { resourceManager: {} };
    const unregister = registerDeliverableDomain(app.resourceManager, db);
    const bindings = attachmentBindings(app);
    const ctx = { state: { currentUser: { id: '7' } } };
    const files = db.collection({
      name: 'sw_attachments',
      fields: ['entity_type', 'entity_id', 'visibility', 'domain', 'filename', 'deleted_at', 'created_at']
        .map(name => ({ name, type: 'string' })),
    });
    bindings.service = {
      register: vi.fn(async (_ctx, input) => {
        const id = 'file-' + input.filename;
        await files.model.create({
          id, filename: input.filename, entity_type: input.entityType, entity_id: input.entityId,
          domain: input.domain, visibility: input.visibility, deleted_at: null,
        });
        return { ...input, id };
      }),
      delete: vi.fn(), list: vi.fn(), thumbnail: vi.fn(), get: vi.fn(),
    };

    const uploaded = await saveNodeDeliverableContent(
      scoped,
      {
        ...query,
        deliverableName,
        status: 'submitted',
        file: { filename: '参数表.csv', contentBase64: Buffer.from('a,b\n1,2').toString('base64') },
      },
      actor,
      ctx,
    );

    expect(uploaded.deliverable.status).toBe('submitted');
    expect(uploaded.eventEmitted).toBe(true);
    expect(rows('rd_ipd_agent_events')).toHaveLength(1);
    expect(rows('rd_ipd_agent_events')[0]).toMatchObject({
      project_id: 'PRJ-A',
      node_key: 'node_tr1',
      event_type: 'deliverable_submitted',
      payload_json: expect.objectContaining({
        deliverable_id: uploaded.deliverable.id,
        deliverable_name: deliverableName,
      }),
    });
    unregister();
  });
});
