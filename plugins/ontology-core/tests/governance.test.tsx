// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { KnowledgeHealth, KnowledgeSearchResult, KnowledgeSnippet, MetricQueryResult, MetricView } from '../src/contracts';
import { OntologyRoute } from '../src/client/OntologyRoute';
import { usingHost, type WorkbenchApi } from '../src/client/host-api';

afterEach(cleanup);

const sampleDraft: KnowledgeSnippet = {
  id: '11111111-1111-4111-8111-111111111111',
  snippet_key: 'pricing.channel.rebate',
  domain_id: 'commercial',
  entity_ref: '22222222-2222-4222-8222-222222222222',
  title: 'Channel Rebate Rule',
  content: 'Apply tiered rebate only after quarterly reconciliation completes.',
  layer: 'learned',
  status: 'draft',
  visibility_roles_json: ['ontology_steward', 'ontology_reader'],
  provenance_json: { source: 'ops-review' },
  created_by: 'author-u1',
  reviewed_by: null,
  review_note: null,
  superseded_by: null,
  lock_version: 0,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
};

const modeledSnippet: KnowledgeSnippet = {
  ...sampleDraft,
  id: '33333333-3333-4333-8333-333333333333',
  snippet_key: 'product.eol.policy',
  domain_id: 'product',
  entity_ref: null,
  title: 'End of Life Policy',
  content: 'Authoritative modeled rule for product lifecycle retirement.',
  layer: 'modeled',
  status: 'approved',
  reviewed_by: 'steward-u2',
};

const learnedSnippet: KnowledgeSnippet = {
  ...sampleDraft,
  id: '44444444-4444-4444-8444-444444444444',
  snippet_key: 'support.rma.tip',
  domain_id: 'support',
  entity_ref: null,
  title: 'RMA Triage Tip',
  content: 'Verify serial prefix before opening a hardware replacement ticket.',
  layer: 'learned',
  status: 'approved',
  reviewed_by: 'steward-u2',
};

const sampleHealth: KnowledgeHealth = {
  pendingDraftCount: 3,
  approvedModeledCount: 12,
  approvedLearnedCount: 8,
  topCited: [
    { ref_type: 'snippet', ref_id: modeledSnippet.id, citations: 24, usefulCount: 22, usefulRate: 22 / 24 },
  ],
  frequentlyCorrected: [
    { ref_type: 'snippet', ref_id: learnedSnippet.id, citations: 10, usefulCount: 3, usefulRate: 0.3 },
  ],
  zeroCitationStale: [
    { id: '55555555-5555-4555-8555-555555555555', snippet_key: 'legacy.sku.note', title: 'Legacy SKU Note' },
  ],
};

const sampleMetric: MetricView = {
  id: '66666666-6666-4666-8666-666666666666',
  metric_code: 'active_entities_total',
  display_name: 'Active Master Entities',
  domain_id: 'platform',
  description: 'Count of active non-expired master entities grouped by type or line.',
  measure_spec_json: { unit: 'entities', formula: 'COUNT(entities WHERE expired_at IS NULL)', certified_by: 'Data Governance' },
  allowed_dimensions_json: ['entity_type', 'owner_line'],
  source_view_key: 'ontology_entity_counts',
  visibility_roles_json: ['ontology_steward', 'ontology_reader'],
  status: 'active',
  lock_version: 2,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-10T10:00:00.000Z',
};

const sampleQueryResult: MetricQueryResult = {
  evidence_grade: 'certified_rule',
  metric_code: 'active_entities_total',
  display_name: 'Active Master Entities',
  dimensions: ['entity_type'],
  rows: [
    { evidence_grade: 'certified_rule', dimensions: { entity_type: 'product_model' }, value: 42 },
    { evidence_grade: 'certified_rule', dimensions: { entity_type: 'cbb_module' }, value: 18 },
  ],
};

describe('OntologyApi Phase 2 typed methods', () => {
  it('routes all 9 governance and metric methods to ontologyWorkbench:<action> POST endpoints', async () => {
    const request = vi.fn(async ({ url }: { url: string }) => {
      if (url.endsWith(':searchKnowledge')) return { data: { data: { entities: [], snippets: [modeledSnippet], metrics: [], nextOffset: null } } };
      if (url.endsWith(':proposeDraft')) return { data: { data: sampleDraft } };
      if (url.endsWith(':listDrafts')) return { data: { data: { items: [sampleDraft], nextOffset: null } } };
      if (url.endsWith(':reviewDraft')) return { data: { data: { ...sampleDraft, status: 'approved', lock_version: 1 } } };
      if (url.endsWith(':submitFeedback')) return { data: { data: { id: 'fb-1' } } };
      if (url.endsWith(':listKnowledgeHealth')) return { data: { data: sampleHealth } };
      if (url.endsWith(':listMetrics')) return { data: { data: { items: [sampleMetric], nextOffset: null } } };
      if (url.endsWith(':upsertMetricView')) return { data: { data: sampleMetric } };
      if (url.endsWith(':queryMetric')) return { data: { data: sampleQueryResult } };
      return { data: { data: {} } };
    });

    const api = usingHost({ request });
    await api.searchKnowledge({ query: 'EOL' });
    await api.proposeDraft({
      snippet_key: 'pricing.channel.rebate',
      domain_id: 'commercial',
      title: 'Channel Rebate Rule',
      content: 'Content',
      visibility_roles_json: [],
    });
    await api.listDrafts({ offset: 0 });
    await api.reviewDraft({ id: sampleDraft.id, action: 'approve', lock_version: 0 });
    await api.submitFeedback({ ref_type: 'snippet', ref_id: modeledSnippet.id, tool_name: 'workbench', useful: true });
    await api.listKnowledgeHealth({ limit: 10 });
    await api.listMetrics({ offset: 0 });
    await api.upsertMetricView({
      metric_code: 'active_entities_total',
      display_name: 'Active Master Entities',
      domain_id: 'platform',
      source_view_key: 'ontology_entity_counts',
      visibility_roles_json: [],
    });
    await api.queryMetric({ metric_code: 'active_entities_total', dimensions: ['entity_type'] });

    expect(request.mock.calls.map(([cfg]) => cfg.url)).toEqual([
      'ontologyWorkbench:searchKnowledge',
      'ontologyWorkbench:proposeDraft',
      'ontologyWorkbench:listDrafts',
      'ontologyWorkbench:reviewDraft',
      'ontologyWorkbench:submitFeedback',
      'ontologyWorkbench:listKnowledgeHealth',
      'ontologyWorkbench:listMetrics',
      'ontologyWorkbench:upsertMetricView',
      'ontologyWorkbench:queryMetric',
    ]);
  });
});

describe('Draft Review Queue UI', () => {
  it('supports inspecting a draft in DetailDrawer, approving with confirmation, and rejecting with required reason', async () => {
    const reviewCalls: unknown[] = [];
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'steward-u2', roles: ['ontology_steward'] }, confirmationRequired: false } as T;
        if (action === 'listDrafts') return { items: [sampleDraft], nextOffset: null } as T;
        if (action === 'reviewDraft') {
          reviewCalls.push(input);
          const payload = input as { action: 'approve' | 'reject'; review_note?: string | null };
          return {
            ...sampleDraft,
            status: payload.action === 'approve' ? 'approved' : 'rejected',
            reviewed_by: 'steward-u2',
            review_note: payload.review_note ?? null,
            lock_version: 1,
          } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/drafts']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Channel Rebate Rule')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Channel Rebate Rule/ }));
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText(sampleDraft.content)).toBeTruthy();

    // Reject button must stay disabled until a reason is entered
    const rejectBtn = within(drawer).getByRole('button', { name: '驳回草稿' }) as HTMLButtonElement;
    expect(rejectBtn.disabled).toBe(true);

    // Approve opens ConfirmDangerDialog first
    fireEvent.click(within(drawer).getByRole('button', { name: '通过发布' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    expect(within(confirmDialog).getByText('确认通过并发布草稿')).toBeTruthy();
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '通过发布' }));

    await waitFor(() => {
      expect(reviewCalls).toHaveLength(1);
    });
    expect(reviewCalls[0]).toEqual({
      id: sampleDraft.id,
      action: 'approve',
      lock_version: 0,
      review_note: null,
    });
  });

  it('gracefully degrades for read-only members without calling listDrafts or showing 403 errors', async () => {
    const called: string[] = [];
    const api: WorkbenchApi = {
      call: async <T,>(action: string) => {
        called.push(action);
        if (action === 'session') return { actor: { id: 'reader-u3', roles: ['ontology_reader'] }, confirmationRequired: false } as T;
        if (action === 'proposeDraft') return sampleDraft as T;
        throw new Error('Unexpected action: ' + action);
      },
    };

    render(<MemoryRouter initialEntries={['/platform/drafts']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText(/当前角色为只读视图/)).toBeTruthy();
    expect(called).toEqual(['session']);
    expect(screen.queryByRole('button', { name: '通过发布' })).toBeNull();
    expect(screen.getByRole('button', { name: '新建草稿' })).toBeTruthy();
  });
});

describe('Knowledge & Health Panel UI', () => {
  it('renders dual-layer badges, KPI stat cards, and submits downgrade/review feedback', async () => {
    const feedbackCalls: unknown[] = [];
    const searchPayload: KnowledgeSearchResult = {
      entities: [],
      snippets: [
        { ...modeledSnippet, evidence_grade: 'certified_rule' },
        { ...learnedSnippet, evidence_grade: 'empirical_estimate' },
      ],
      metrics: [{ ...sampleMetric, evidence_grade: 'certified_rule' }],
      nextOffset: null,
    };
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'reader-u3', roles: ['ontology_reader'] }, confirmationRequired: false } as T;
        if (action === 'listKnowledgeHealth') return sampleHealth as T;
        if (action === 'searchKnowledge') return searchPayload as T;
        if (action === 'submitFeedback') {
          feedbackCalls.push(input);
          return { id: 'fb-new' } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/knowledge']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('End of Life Policy')).toBeTruthy();
    expect(screen.getByText('建模层 · 认证优先')).toBeTruthy();
    expect(screen.getByText('经验碎片层')).toBeTruthy();
    // KPI total approved = 12 + 8 = 20
    expect(screen.getByText('20')).toBeTruthy();

    // Switch to Health Governance tab and trigger one-click flag/review
    fireEvent.click(screen.getByRole('tab', { name: /健康度治理/ }));
    expect(await screen.findByText('高负面反馈待治理')).toBeTruthy();
    expect(screen.getByText('3/10 (30%)')).toBeTruthy();

    const flagButtons = screen.getAllByRole('button', { name: '降级 / 复核' });
    fireEvent.click(flagButtons[0]!);
    await waitFor(() => {
      expect(feedbackCalls).toHaveLength(1);
    });
    expect(feedbackCalls[0]).toMatchObject({
      ref_type: 'snippet',
      ref_id: learnedSnippet.id,
      useful: false,
    });
  });

  it('clears the feedback note input when switching selected snippets in DetailDrawer', async () => {
    const searchPayload: KnowledgeSearchResult = {
      entities: [],
      snippets: [
        { ...modeledSnippet, evidence_grade: 'certified_rule' },
        { ...learnedSnippet, evidence_grade: 'empirical_estimate' },
      ],
      metrics: [],
      nextOffset: null,
    };
    const api: WorkbenchApi = {
      call: async <T,>(action: string) => {
        if (action === 'session') return { actor: { id: 'reader-u3', roles: ['ontology_reader'] }, confirmationRequired: false } as T;
        if (action === 'listKnowledgeHealth') return sampleHealth as T;
        if (action === 'searchKnowledge') return searchPayload as T;
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/knowledge']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('End of Life Policy')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /End of Life Policy/ }));
    const drawer = await screen.findByRole('dialog');
    const noteInput = within(drawer).getByLabelText('降级 / 复核') as HTMLInputElement;
    fireEvent.change(noteInput, { target: { value: 'Needs update for Q4 policy' } });
    expect(noteInput.value).toBe('Needs update for Q4 policy');

    // Navigate to next snippet via DetailDrawer ArrowDown (from non-editable target)
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(await within(drawer).findByText(learnedSnippet.content)).toBeTruthy();
    expect((within(drawer).getByLabelText('降级 / 复核') as HTMLInputElement).value).toBe('');
  });
});

describe('Certified Metric Explorer UI', () => {
  it('runs read-only metric dry run in DetailDrawer and hides write controls for read-only roles', async () => {
    const queryCalls: unknown[] = [];
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'reader-u3', roles: ['ontology_reader'] }, confirmationRequired: false } as T;
        if (action === 'listMetrics') return { items: [sampleMetric], nextOffset: null } as T;
        if (action === 'queryMetric') {
          queryCalls.push(input);
          return sampleQueryResult as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/metrics']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Active Master Entities')).toBeTruthy();
    // Read-only user cannot create or edit metrics
    expect(screen.queryByRole('button', { name: '新建指标' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Active Master Entities/ }));
    expect(await screen.findByText('COUNT(entities WHERE expired_at IS NULL)')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '编辑指标' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '执行试算' }));
    expect(await screen.findByText('42')).toBeTruthy();
    expect(screen.getByText('18')).toBeTruthy();
    const dryRunTable = screen.getByRole('table', { name: '只读试算' });
    expect(dryRunTable.getAttribute('data-slot')).toBe('table');
    expect(dryRunTable.closest('.sw-data-card .sw-data-card-body .sw-table-frame')).toBeTruthy();
    expect(queryCalls).toEqual([{ metric_code: 'active_entities_total', dimensions: ['entity_type'] }]);
  });

  it('ignores stale dry-run async responses when switching to another metric', async () => {
    const secondMetric: MetricView = {
      ...sampleMetric,
      id: '77777777-7777-4777-8777-777777777777',
      metric_code: 'open_conflicts_total',
      display_name: 'Open Conflicts Total',
      source_view_key: 'ontology_conflict_summary',
      allowed_dimensions_json: ['conflict_kind'],
    };
    let resolveFirst!: (value: MetricQueryResult) => void;
    const firstPromise = new Promise<MetricQueryResult>(resolve => { resolveFirst = resolve; });
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'reader-u3', roles: ['ontology_reader'] }, confirmationRequired: false } as T;
        if (action === 'listMetrics') return { items: [sampleMetric, secondMetric], nextOffset: null } as T;
        if (action === 'queryMetric') {
          const payload = input as { metric_code: string };
          if (payload.metric_code === sampleMetric.metric_code) return firstPromise as Promise<T>;
          return {
            metric_code: secondMetric.metric_code,
            display_name: secondMetric.display_name,
            dimensions: ['conflict_kind'],
            rows: [{ dimensions: { conflict_kind: 'duplicate' }, value: 7 }],
          } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/metrics']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Active Master Entities')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Active Master Entities/ }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: '执行试算' }));

    // Switch to second metric while first dry-run is still pending
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(await within(drawer).findByText('open_conflicts_total')).toBeTruthy();

    // Resolve stale first request — must not overwrite the second metric drawer
    resolveFirst(sampleQueryResult);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(within(drawer).queryByText('42')).toBeNull();
    expect(within(drawer).queryByText('product_model')).toBeNull();

    // Fresh dry-run on second metric still works immediately
    fireEvent.click(within(drawer).getByRole('button', { name: '执行试算' }));
    expect(await within(drawer).findByText('duplicate')).toBeTruthy();
    expect(within(drawer).getByText('7')).toBeTruthy();
  });

  it('preserves unshown extension fields in measure_spec_json when editing a metric', async () => {
    const metricWithExtras: MetricView = {
      ...sampleMetric,
      measure_spec_json: {
        unit: 'entities',
        formula: 'COUNT(*)',
        certified_by: 'Data Governance',
        aggregation: 'count_distinct',
        window_days: 30,
        tags: ['core', 'sla'],
      },
    };
    const upsertCalls: unknown[] = [];
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'steward-u2', roles: ['ontology_steward'] }, confirmationRequired: false } as T;
        if (action === 'listMetrics') return { items: [metricWithExtras], nextOffset: null } as T;
        if (action === 'upsertMetricView') {
          upsertCalls.push(input);
          const payload = input as Partial<MetricView>;
          return { ...metricWithExtras, ...payload, lock_version: metricWithExtras.lock_version + 1 } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/metrics']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Active Master Entities')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Active Master Entities/ }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: '编辑指标' }));
    fireEvent.change(within(drawer).getByLabelText('单位'), { target: { value: 'records' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '保存指标' }));

    await waitFor(() => {
      expect(upsertCalls).toHaveLength(1);
    });
    expect(upsertCalls[0]).toMatchObject({
      metric_code: 'active_entities_total',
      lock_version: 2,
      measure_spec_json: {
        unit: 'records',
        formula: 'COUNT(*)',
        certified_by: 'Data Governance',
        aggregation: 'count_distinct',
        window_days: 30,
        tags: ['core', 'sla'],
      },
    });
  });

  it('allows stewards to create a certified metric via upsertMetricView', async () => {
    const upsertCalls: unknown[] = [];
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'steward-u2', roles: ['ontology_steward'] }, confirmationRequired: false } as T;
        if (action === 'listMetrics') return { items: [sampleMetric], nextOffset: null } as T;
        if (action === 'upsertMetricView') {
          upsertCalls.push(input);
          return { ...sampleMetric, metric_code: 'open_conflicts', display_name: 'Open Conflicts' } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/metrics']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Active Master Entities')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '新建指标' }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.change(within(drawer).getByLabelText('指标编码'), { target: { value: 'open_conflicts' } });
    fireEvent.change(within(drawer).getByLabelText('指标名称'), { target: { value: 'Open Conflicts' } });
    fireEvent.change(within(drawer).getByLabelText('业务域'), { target: { value: 'platform' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '保存指标' }));

    await waitFor(() => {
      expect(upsertCalls).toHaveLength(1);
    });
    expect(upsertCalls[0]).toMatchObject({
      metric_code: 'open_conflicts',
      display_name: 'Open Conflicts',
      domain_id: 'platform',
      source_view_key: 'ontology_entity_counts',
    });
  });
});
