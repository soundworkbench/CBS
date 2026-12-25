import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { createConfigActions } from '../src/server/admin-config/actions';
import { configCollections, HISTORY } from '../src/server/admin-config/collections';
import { BUILTIN_IPD_TEMPLATES, DEFAULT_IPD_PDP_TEMPLATE, loadIpdTemplate, seedIpdTemplatesAndPreReview } from '../src/server/ipd/pmo-prereview-seed';
import { listIpdTemplatesAdmin, saveIpdTemplateAdmin } from '../src/server/ipd/template-admin-service';
import { makeAccessCtx } from './fixtures/access-control-db';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (c: unknown) => c }));

function fixture(role = 'rd_pmo') {
  const mock = createSchemaEnforcingMockDb();
  const db = mock as unknown as Database;
  for (const def of configCollections) db.collection(def);
  mock._tables.get('rolesUsers')!.push({ userId: 7, roleName: role });
  return { db, mock, actions: createConfigActions(db) };
}

describe('IPD 模板管理', () => {
  it('旧模板补齐会后归档默认值，显式设置在重新加载后仍然生效', async () => {
    const { db, mock } = fixture();
    await seedIpdTemplatesAndPreReview(db, [BUILTIN_IPD_TEMPLATES[0]]);
    const row = mock._tables.get('rd_ipd_templates')![0];
    row.deliverables_schema_json = BUILTIN_IPD_TEMPLATES[0].deliverables.map(({ deliveryTiming, ...d }) => d);
    const [draft] = await listIpdTemplatesAdmin(db);
    expect(draft.deliverables.filter(d => d.deliveryTiming === 'post_review_auto_archive')).toHaveLength(6);
    expect(draft.deliverables.find(d => d.name === '市场评审报告')?.deliveryTiming).toBe('pre_review_required');
    expect(draft.reviewInitiatorPolicy).toEqual({
      allowAdmin: true, allowPmo: true, allowProjectOwner: true, allowLineOwner: true,
    });
    draft.reviewInitiatorPolicy!.allowProjectOwner = false;
    draft.deliverables.find(d => d.name === '任务书评审决议')!.deliveryTiming = 'pre_review_required';
    const saved = await saveIpdTemplateAdmin(db, draft, '7');
    expect(await loadIpdTemplate(db, draft.templateKey)).toEqual(saved);
    expect(saved.reviewInitiatorPolicy?.allowProjectOwner).toBe(false);
    expect(saved.deliverables.find(d => d.name === '任务书评审决议')?.deliveryTiming).toBe('pre_review_required');
  });

  it.each([undefined, null, ''])('旧模板按目录编号及节点槽位继承时序（%s）', async deliveryTiming => {
    const { db, mock } = fixture();
    const template = BUILTIN_IPD_TEMPLATES[0];
    await seedIpdTemplatesAndPreReview(db, [template]);
    const row = mock._tables.get('rd_ipd_templates')![0];
    row.nodes_schema_json = template.nodes.map(n => ({ ...n, deliverables: [] }));
    row.deliverables_schema_json = template.deliverables.map(d =>
      d.key === 'pdf26_1_13_2' ? { ...d, deliveryTiming, name: '任务书决定' } :
      d.key === 'pdf26_3_22_7' ? { ...d, deliveryTiming, key: 'legacy_3_22', name: '研发 评审决议' } : d);
    const loaded = await loadIpdTemplate(db, template.templateKey);
    for (const key of ['pdf26_1_13_2', 'legacy_3_22']) {
      expect(loaded?.deliverables.find(d => d.key === key)?.deliveryTiming).toBe('post_review_auto_archive');
    }
  });

  it('round-trips all built-in templates on a cold database', async () => {
    const { db } = fixture();
    const initial = await listIpdTemplatesAdmin(db);
    expect(initial).toMatchObject(BUILTIN_IPD_TEMPLATES);
    for (const template of initial) await saveIpdTemplateAdmin(db, template, '7');
    expect(await listIpdTemplatesAdmin(db)).toEqual(initial.map(t => ({ ...t, lockVersion: 1 })));
  });

  it('updates seeded legacy phases, nodes, deliverables, review rules and thresholds atomically', async () => {
    const { db, mock } = fixture();
    await seedIpdTemplatesAndPreReview(db, [DEFAULT_IPD_PDP_TEMPLATE]);
    const [draft] = await listIpdTemplatesAdmin(db);
    draft.isActive = false;
    draft.phases[0].label = '立项准备';
    draft.nodes[2].blockThreshold = 2;
    draft.maxRegularFailBeforeBlock = 4;
    draft.deliverables[0].name = '立项文档';
    draft.criteria[0].isVeto = true;
    draft.criteria[2].isVeto = false;
    const saved = await saveIpdTemplateAdmin(db, draft, '7');
    expect(saved).toEqual({ ...draft, lockVersion: 1 });
    expect(await listIpdTemplatesAdmin(db)).toEqual([saved]);
    expect(await loadIpdTemplate(db, draft.templateKey)).toEqual(saved);
    await expect(saveIpdTemplateAdmin(db, draft, '8')).rejects.toMatchObject({ status: 409 });
    expect(mock._tables.get(HISTORY)).toMatchObject([{ actor: '7', version: 1, previous: DEFAULT_IPD_PDP_TEMPLATE, payload: saved }]);
    vi.spyOn(db.getCollection(HISTORY)!.model, 'create').mockRejectedValueOnce(new Error('audit failed'));
    await expect(saveIpdTemplateAdmin(db, { ...saved, name: '再次修改' }, '8')).rejects.toThrow('audit failed');
    expect(await listIpdTemplatesAdmin(db)).toEqual([saved]);
  });

  it('rejects invalid references, extra keys, personal data and malformed thresholds without writes', async () => {
    const { db, mock } = fixture();
    const t = DEFAULT_IPD_PDP_TEMPLATE;
    for (const patch of [
      { maxRegularFailBeforeBlock: 0 }, { nodes: [] }, { phases: [...t.phases, t.phases[0]] },
      { reviewInitiatorPolicy: { allowProjectOwner: 'yes' } },
      { deliverables: [{ ...t.deliverables[0], deliveryTiming: 'unknown' }] },
      { criteria: [{ ...t.criteria[0], isVeto: 1 }] }, { criteria: [{ ...t.criteria[0], nodeKey: 'missing' }] },
      { guardrails: [{ ...t.guardrails[0], unknown: 'x' }] },
      { deliverables: [{ ...t.deliverables[0], description: ['sample', 'example.invalid'].join('@') }] },
    ]) {
      await expect(saveIpdTemplateAdmin(db, { ...t, ...patch }, '7')).rejects.toMatchObject({ status: 422 });
    }
    expect(mock._tables.get('rd_ipd_templates')).toEqual([]);
    expect(mock._tables.get(HISTORY)).toEqual([]);
  });

  it.each(['rd_pmo', 'rd_builder', 'admin', 'root', 'rd_member', 'rd_viewer', 'guest'])(
    'checks database roles for %s on both template actions', async role => {
      const { db, actions, mock } = fixture(role);
      const user = { id: 7, roles: ['root'] };
      const status = role === 'guest' ? 401 : ['rd_member', 'rd_viewer'].includes(role) ? 403 : 200;
      const list = makeAccessCtx(db, { user });
      await actions.ipdTemplateAdminList(list, async () => {});
      expect(list.status).toBe(status);
      const save = makeAccessCtx(db, { user, body: { ...DEFAULT_IPD_PDP_TEMPLATE } });
      await actions.ipdTemplateAdminSave(save, async () => {});
      expect(save.status).toBe(status);
      expect(mock._tables.get(HISTORY)).toHaveLength(status === 200 ? 1 : 0);
      if (status === 200) {
        await actions.ipdTemplateAdminSave(list, async () => {});
        expect(list.status).toBe(405);
      }
    });
});
