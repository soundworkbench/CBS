// @vitest-environment jsdom
import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  DraftImpact,
  Entity360,
  KnowledgeHealth,
  KnowledgeSearchResult,
  KnowledgeSnippet,
  LockedNode,
  MetricQueryResult,
  MetricView,
} from '../src/contracts';
import { OntologyRoute } from '../src/client/OntologyRoute';
import { OntologyWorkbenchApp } from '../src/client/OntologyWorkbenchApp';
import { usingHost, type WorkbenchApi } from '../src/client/host-api';
import { EvidenceGradePill } from '../src/client/TableControls';
import { formatMetricUnit, formatRoleLabel } from '../src/client/i18n';
import { listAllLockedNodes, MAX_LOCKED_NODE_PAGES } from '../src/client/resources';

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
  it('distinguishes missing counts from zero and renders both rankings independently of the search page', async () => {
    const search: KnowledgeSearchResult = {
      entities: [], metrics: [], nextOffset: null,
      snippets: [
        { ...modeledSnippet, evidence_grade: 'certified_rule' },
        { ...learnedSnippet, evidence_grade: 'empirical_estimate', citationCount: 0 },
        { ...modeledSnippet, id: 'outside', title: 'Outside ranking', evidence_grade: 'certified_rule', citationCount: 7 },
      ],
    };
    const health: KnowledgeHealth = {
      ...sampleHealth,
      topCited: [
        { ...sampleHealth.topCited[0]!, displayName: 'Ranked snippet' },
        { ref_type: 'metric', ref_id: sampleMetric.id, displayName: sampleMetric.display_name,
          trustTier: 'empirical_estimate', citations: 10, usefulCount: 8, usefulRate: 0.8 },
      ],
      frequentlyCorrected: [
        { ...sampleHealth.frequentlyCorrected[0]!, displayName: 'Updated rule', trustTier: 'certified_rule' },
        { ref_type: 'entity', ref_id: sampleDraft.entity_ref!, displayName: 'Example model',
          citations: 2, usefulCount: 1, usefulRate: 0.5 },
      ],
    };
    const api: WorkbenchApi = {
      call: async <T,>(action: string) =>
        (action === 'searchKnowledge' ? search : action === 'listKnowledgeHealth' ? health : {}) as T,
    };
    render(<MemoryRouter initialEntries={['/platform/knowledge']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    const results = await screen.findByRole('table', { name: '检索结果' });
    expect(within(results).getByText('引用次数').getAttribute('align')).toBe('right');
    for (const [title, value] of [[modeledSnippet.title, '—'], [learnedSnippet.title, '0'], ['Outside ranking', '7']] as const) {
      const row = within(results).getByText(title).closest('tr')!;
      expect(within(row).getByText(value).closest('td')?.getAttribute('align')).toBe('right');
    }
    fireEvent.click(screen.getByRole('tab', { name: /健康度治理/ }));
    const top = within(screen.getByRole('table', { name: '高频引用榜单' }));
    const corrected = within(screen.getByRole('table', { name: '高负面反馈待治理' }));
    for (const table of [top, corrected]) {
      expect(table.getByText('引用次数').getAttribute('align')).toBe('right');
      expect(table.getByText('知识对象')).toBeTruthy();
      expect(table.getByText('有用率')).toBeTruthy();
    }
    expect(within(top.getByText('Ranked snippet').closest('tr')!).getByText('未提供')).toBeTruthy();
    const metricRow = within(top.getByText(sampleMetric.display_name).closest('tr')!);
    expect(metricRow.getByText(sampleMetric.id)).toBeTruthy();
    expect(metricRow.getByText('经验参考')).toBeTruthy();
    expect(metricRow.getByText('80%（8/10）')).toBeTruthy();
    expect(within(corrected.getByText('Updated rule').closest('tr')!).getByText('已认证规则')).toBeTruthy();
    const link = corrected.getByRole('link', { name: 'Example model' });
    expect(link.getAttribute('href')).toBe('/platform/entities/' + sampleDraft.entity_ref);
    expect(within(link.closest('tr')!).getByText('未提供')).toBeTruthy();
  });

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
    expect(screen.getByText('30%（3/10）')).toBeTruthy();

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

describe('Phase 2 Governance: Draft Impact, Node Locks, Evidence Grade & Visual Polish', () => {
  const highRiskImpact: DraftImpact = {
    draft_id: sampleDraft.id,
    risk_level: 'high',
    locked_targets: [
      { target_kind: 'rule', target_key: 'pricing.channel.rebate', lock_reason: 'Q4 pricing freeze' },
    ],
    affected_entities_count: 5,
    affected_relations_count: 8,
    affected_metrics: [
      { metric_code: 'gross_margin_rate', display_name: 'Gross Margin Rate' },
    ],
    modeled_override_count: 2,
    summary: {
      domain_id: 'commercial',
      snippet_key: 'pricing.channel.rebate',
      scope: 'domain',
      layer: 'learned',
      affected_metrics_count: 1,
      locked_targets_count: 1,
    },
  };

  it('auto-loads impact report in draft drawer, blocks non-admin on locked target, and lets admin override via ConfirmDangerDialog', async () => {
    const reviewCalls: unknown[] = [];
    let currentRoles = ['ontology_steward'];
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'reviewer-u9', roles: currentRoles }, confirmationRequired: false } as T;
        if (action === 'listDrafts') return { items: [sampleDraft], nextOffset: null } as T;
        if (action === 'previewDraftImpact') return highRiskImpact as T;
        if (action === 'reviewDraft') {
          reviewCalls.push(input);
          return { ...sampleDraft, status: 'approved', reviewed_by: 'reviewer-u9', lock_version: 1 } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    // 1) Non-admin reviewer sees high-risk impact card & locked warning, approve button is disabled
    const firstRender = render(<MemoryRouter initialEntries={['/platform/drafts']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Channel Rebate Rule')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Channel Rebate Rule/ }));
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText('高风险')).toBeTruthy();
    expect(within(drawer).getByText('命中已锁定核心节点')).toBeTruthy();
    expect(within(drawer).getByText('Q4 pricing freeze')).toBeTruthy();
    expect(within(drawer).getByText(/Gross Margin Rate/)).toBeTruthy();
    expect(within(drawer).getByText(/非管理员不可审批发布/)).toBeTruthy();
    expect((within(drawer).getByRole('button', { name: '通过发布' }) as HTMLButtonElement).disabled).toBe(true);
    firstRender.unmount();

    // 2) Admin (root) can approve via ConfirmDangerDialog with explicit override_lock: true
    currentRoles = ['root'];
    render(<MemoryRouter initialEntries={['/platform/drafts']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Channel Rebate Rule')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Channel Rebate Rule/ }));
    const adminDrawer = await screen.findByRole('dialog');
    expect(await within(adminDrawer).findByText('高风险')).toBeTruthy();
    const approveBtn = within(adminDrawer).getByRole('button', { name: '通过发布' }) as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(false);
    fireEvent.click(approveBtn);

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('确认覆写锁定并发布草稿')).toBeTruthy();
    expect(within(dialog).getByText(/pricing\.channel\.rebate/)).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '覆写锁定并发布' }));

    await waitFor(() => expect(reviewCalls).toHaveLength(1));
    expect(reviewCalls[0]).toEqual({
      id: sampleDraft.id,
      action: 'approve',
      lock_version: 0,
      review_note: null,
      override_lock: true,
    });
  });

  it('ignores stale previewDraftImpact responses when switching drafts', async () => {
    const secondDraft: KnowledgeSnippet = {
      ...sampleDraft,
      id: '99999999-9999-4999-8999-999999999999',
      snippet_key: 'ops.safe.note',
      title: 'Safe Ops Note',
    };
    let resolveFirst!: (value: DraftImpact) => void;
    const firstPromise = new Promise<DraftImpact>(resolve => { resolveFirst = resolve; });
    const lowRiskImpact: DraftImpact = {
      ...highRiskImpact,
      draft_id: secondDraft.id,
      risk_level: 'low',
      locked_targets: [],
      affected_entities_count: 0,
      affected_relations_count: 0,
      affected_metrics: [],
      modeled_override_count: 0,
    };

    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'admin-u1', roles: ['root'] }, confirmationRequired: false } as T;
        if (action === 'listDrafts') return { items: [sampleDraft, secondDraft], nextOffset: null } as T;
        if (action === 'previewDraftImpact') {
          const payload = input as { draft_id: string };
          if (payload.draft_id === sampleDraft.id) return firstPromise as Promise<T>;
          return lowRiskImpact as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/drafts']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Channel Rebate Rule')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Channel Rebate Rule/ }));
    const drawer = await screen.findByRole('dialog');

    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(await within(drawer).findByText('低风险')).toBeTruthy();

    resolveFirst(highRiskImpact);
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(within(drawer).queryByText('高风险')).toBeNull();
    expect(within(drawer).queryByText('Q4 pricing freeze')).toBeNull();
  });

  it('displays locked entity badge, allows admin lock/unlock via setNodeLock, and hides lock controls for members', async () => {
    const entityId = '550e8400-e29b-41d4-a716-446655440102';
    const entity360: Entity360 = {
      entity: {
        id: 'row-1',
        entity_id: entityId,
        entity_type: 'product_model',
        canonical_code: 'MOD-88',
        display_name: 'Core Platform Drive',
        owner_line: 'Line A',
        status: 'active',
        attrs_json: {},
        valid_at: '2026-01-01T00:00:00.000Z',
        invalid_at: null,
        created_at: '2026-01-01T00:00:00.000Z',
        expired_at: null,
        provenance_json: {},
        lock_version: 1,
      },
      crosswalks: [],
      incoming_relations: [],
      outgoing_relations: [],
      open_conflicts: [],
      recent_audit: [],
    };
    const activeEntityLock: LockedNode = {
      id: 'lock-1',
      target_kind: 'entity',
      target_key: entityId,
      lock_reason: 'Baseline frozen',
      locked_by: 'admin-u1',
      locked_at: '2026-12-10T00:00:00.000Z',
      active: true,
      lock_version: 0,
    };
    const lockCalls: unknown[] = [];
    let currentRoles = ['root'];
    let lockedItems: LockedNode[] = [activeEntityLock];

    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'u-1', roles: currentRoles }, confirmationRequired: false } as T;
        if (action === 'listEntities') return { items: [entity360.entity], total: 1, nextOffset: null } as T;
        if (action === 'listLockedNodes') return { items: lockedItems, nextOffset: null } as T;
        if (action === 'getEntity360') return entity360 as T;
        if (action === 'setNodeLock') {
          lockCalls.push(input);
          const payload = input as { active: boolean; lock_reason?: string; lock_version?: number };
          const next: LockedNode = {
            ...activeEntityLock,
            active: payload.active,
            lock_reason: payload.lock_reason ?? activeEntityLock.lock_reason,
            lock_version: (payload.lock_version ?? 0) + 1,
          };
          lockedItems = next.active ? [next] : [];
          return next as T;
        }
        return { items: [], total: 0, nextOffset: null } as T;
      },
    };

    // Admin view: sees locked badge, unlocks, then re-locks with a reason
    const adminView = render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Core Platform Drive')).toBeTruthy();
    expect(await screen.findByText('已锁定')).toBeTruthy();

    fireEvent.click(screen.getByText('MOD-88'));
    const drawer = await screen.findByRole('dialog');
    expect(await within(drawer).findByText(/Baseline frozen/)).toBeTruthy();
    fireEvent.click(within(drawer).getByRole('button', { name: '解除锁定' }));
    await waitFor(() => expect(lockCalls).toHaveLength(1));
    expect(lockCalls[0]).toMatchObject({ target_kind: 'entity', target_key: entityId, active: false, lock_version: 0 });

    // Re-lock with brief reason
    fireEvent.click(await within(drawer).findByRole('button', { name: '锁定防误改' }));
    fireEvent.change(within(drawer).getByLabelText('锁定原因'), { target: { value: 'Audit freeze' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '确认锁定' }));
    await waitFor(() => expect(lockCalls).toHaveLength(2));
    expect(lockCalls[1]).toMatchObject({ target_kind: 'entity', target_key: entityId, active: true, lock_reason: 'Audit freeze', lock_version: 1 });
    adminView.unmount();

    // Non-admin member: sees locked badge & reason, no lock/unlock buttons
    currentRoles = ['ontology_reader'];
    render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Core Platform Drive')).toBeTruthy();
    expect(await screen.findByText('已锁定')).toBeTruthy();
    fireEvent.click(screen.getByText('MOD-88'));
    const readerDrawer = await screen.findByRole('dialog');
    expect(await within(readerDrawer).findByText(/Audit freeze/)).toBeTruthy();
    expect(within(readerDrawer).queryByRole('button', { name: '解除锁定' })).toBeNull();
    expect(within(readerDrawer).queryByRole('button', { name: '锁定防误改' })).toBeNull();
  });

  it('does not leak prior entity target_key or lock_version when unlocking A then switching to B in fullscreen EntityPanorama', async () => {
    const entityAId = '550e8400-e29b-41d4-a716-446655440201';
    const entityBId = '550e8400-e29b-41d4-a716-446655440202';
    const entityA360: Entity360 = {
      entity: {
        id: 'row-a',
        entity_id: entityAId,
        entity_type: 'product_model',
        canonical_code: 'MOD-A',
        display_name: 'Entity Alpha',
        owner_line: 'Line A',
        status: 'active',
        attrs_json: {},
        valid_at: '2026-01-01T00:00:00.000Z',
        invalid_at: null,
        created_at: '2026-01-01T00:00:00.000Z',
        expired_at: null,
        provenance_json: {},
        lock_version: 1,
      },
      crosswalks: [],
      incoming_relations: [],
      outgoing_relations: [
        {
          id: 'rel-a-b',
          relation_type: 'uses',
          from_entity_id: entityAId,
          to_entity_id: entityBId,
          attrs_json: {},
          valid_at: '2026-01-01T00:00:00.000Z',
          invalid_at: null,
          created_at: '2026-01-01T00:00:00.000Z',
          expired_at: null,
          provenance_json: {},
          lock_version: 0,
          from_display_name: 'Entity Alpha',
          from_canonical_code: 'MOD-A',
          to_display_name: 'Entity Beta',
          to_canonical_code: 'MOD-B',
        },
      ],
      open_conflicts: [],
      recent_audit: [],
    };
    const entityB360: Entity360 = {
      entity: {
        id: 'row-b',
        entity_id: entityBId,
        entity_type: 'product_model',
        canonical_code: 'MOD-B',
        display_name: 'Entity Beta',
        owner_line: 'Line B',
        status: 'active',
        attrs_json: {},
        valid_at: '2026-01-01T00:00:00.000Z',
        invalid_at: null,
        created_at: '2026-01-01T00:00:00.000Z',
        expired_at: null,
        provenance_json: {},
        lock_version: 1,
      },
      crosswalks: [],
      incoming_relations: [],
      outgoing_relations: [],
      open_conflicts: [],
      recent_audit: [],
    };
    const lockA: LockedNode = {
      id: 'lock-a',
      target_kind: 'entity',
      target_key: entityAId,
      lock_reason: 'Freeze A',
      locked_by: 'admin-u1',
      locked_at: '2026-12-10T00:00:00.000Z',
      active: true,
      lock_version: 4,
    };
    const lockCalls: Array<Record<string, unknown>> = [];
    let lockedItems: LockedNode[] = [lockA];

    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'admin-u1', roles: ['root'] }, confirmationRequired: false } as T;
        if (action === 'listEntities') return { items: [entityA360.entity, entityB360.entity], total: 2, nextOffset: null } as T;
        if (action === 'listLockedNodes') return { items: lockedItems, nextOffset: null } as T;
        if (action === 'getEntity360') {
          const payload = input as { entity_id: string };
          return (payload.entity_id === entityBId ? entityB360 : entityA360) as T;
        }
        if (action === 'setNodeLock') {
          const payload = input as { target_kind: 'entity'; target_key: string; active: boolean; lock_reason?: string; lock_version?: number };
          lockCalls.push(payload);
          const next: LockedNode = {
            id: `lock-${payload.target_key}`,
            target_kind: 'entity',
            target_key: payload.target_key,
            lock_reason: payload.lock_reason ?? 'Freeze A',
            locked_by: 'admin-u1',
            locked_at: '2026-12-10T00:00:00.000Z',
            active: payload.active,
            lock_version: (payload.lock_version ?? 0) + 1,
          };
          lockedItems = next.active ? [next] : [];
          return next as T;
        }
        return { items: [], total: 0, nextOffset: null } as T;
      },
    };

    render(<OntologyWorkbenchApp api={api} locale="zh-CN" />);
    expect(await screen.findByText('Entity Alpha')).toBeTruthy();

    // Open Entity A preview drawer and enter fullscreen EntityPanorama
    fireEvent.click(screen.getByText('MOD-A'));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: '全屏查看' }));
    expect(await screen.findByText(/Freeze A/)).toBeTruthy();

    // 1) Admin unlocks Entity A
    fireEvent.click(screen.getByRole('button', { name: '解除锁定' }));
    await waitFor(() => expect(lockCalls).toHaveLength(1));
    expect(lockCalls[0]).toEqual({
      target_kind: 'entity',
      target_key: entityAId,
      active: false,
      lock_version: 4,
    });

    // 2) Switch directly to unlocked Entity B in fullscreen EntityPanorama
    fireEvent.click(screen.getByRole('button', { name: /Entity Beta/ }));
    expect(await screen.findByRole('heading', { name: 'Entity Beta' })).toBeTruthy();

    // 3) Lock Entity B — must submit B's target_key and must NOT include A's lock_version
    fireEvent.click(screen.getByRole('button', { name: '锁定防误改' }));
    fireEvent.change(screen.getByLabelText('锁定原因'), { target: { value: 'Protect B' } });
    fireEvent.click(screen.getByRole('button', { name: '确认锁定' }));
    await waitFor(() => expect(lockCalls).toHaveLength(2));
    expect(lockCalls[1]).toEqual({
      target_kind: 'entity',
      target_key: entityBId,
      active: true,
      lock_reason: 'Protect B',
    });
  });

  it('renders three-tier evidence grade badges, pending_data degraded label, metric locks, and humanized unit/role labels', async () => {
    const pendingMetric: MetricView & { evidence_grade: 'empirical_estimate' } = {
      ...sampleMetric,
      id: '88888888-8888-4888-8888-888888888888',
      metric_code: 'per_head_revenue',
      display_name: 'Per Head Revenue',
      measure_spec_json: { unit: 'currency_per_head', source_state: 'pending_data' },
      visibility_roles_json: ['ontology_steward', 'ontology_reader'],
      evidence_grade: 'empirical_estimate',
    };
    const ratioMetric: MetricView & { evidence_grade: 'certified_rule' } = {
      ...sampleMetric,
      metric_code: 'conversion_ratio',
      display_name: 'Conversion Ratio',
      measure_spec_json: { unit: 'ratio' },
      visibility_roles_json: ['root'],
      evidence_grade: 'certified_rule',
    };
    const lockCalls: unknown[] = [];

    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'admin-u1', roles: ['root'] }, confirmationRequired: false } as T;
        if (action === 'listMetrics') return { items: [ratioMetric, pendingMetric], nextOffset: null } as T;
        if (action === 'listLockedNodes') return { items: [], nextOffset: null } as T;
        if (action === 'setNodeLock') {
          lockCalls.push(input);
          const payload = input as { target_key: string; active: boolean; lock_reason?: string };
          return {
            id: 'mlock-1',
            target_kind: 'metric',
            target_key: payload.target_key,
            lock_reason: payload.lock_reason ?? '',
            locked_by: 'admin-u1',
            locked_at: '2026-12-10T00:00:00.000Z',
            active: payload.active,
            lock_version: 0,
          } as T;
        }
        if (action === 'queryMetric') {
          return {
            evidence_grade: 'empirical_estimate',
            metric_code: pendingMetric.metric_code,
            display_name: pendingMetric.display_name,
            dimensions: ['entity_type'],
            rows: [
              { evidence_grade: 'empirical_estimate', source_state: 'pending_data', dimensions: { entity_type: 'product_model' }, value: 0 },
            ],
          } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform/metrics']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Conversion Ratio')).toBeTruthy();
    expect(screen.getByText('比率(%)')).toBeTruthy();
    expect(screen.getByText('人均产值')).toBeTruthy();
    expect(screen.getByText('系统管理员')).toBeTruthy();
    expect(screen.getByText('本体管理员')).toBeTruthy();
    expect(screen.getByText('只读成员')).toBeTruthy();
    expect(screen.getByText('已认证规则')).toBeTruthy();
    expect(screen.getByText('经验参考 · 待接入/估算')).toBeTruthy();

    // Open pending metric drawer, lock as admin, and dry-run to verify degraded evidence grade
    fireEvent.click(screen.getByRole('button', { name: /Per Head Revenue/ }));
    const drawer = await screen.findByRole('dialog');
    fireEvent.click(within(drawer).getByRole('button', { name: '锁定防误改' }));
    fireEvent.change(within(drawer).getByLabelText('锁定原因'), { target: { value: 'Finance口径冻结' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '确认锁定' }));
    await waitFor(() => expect(lockCalls).toHaveLength(1));
    expect(lockCalls[0]).toMatchObject({ target_kind: 'metric', target_key: 'per_head_revenue', active: true, lock_reason: 'Finance口径冻结' });

    fireEvent.click(within(drawer).getByRole('button', { name: '执行试算' }));
    const dryRunTable = await within(drawer).findByRole('table', { name: '只读试算' });
    expect(within(dryRunTable).getByText('经验参考 · 待接入/估算')).toBeTruthy();

    // Direct unit/role/grade bilingual checks
    expect(formatMetricUnit('ratio', true)).toBe('比率(%)');
    expect(formatMetricUnit('currency_per_head', true)).toBe('人均产值');
    expect(formatMetricUnit('distribution', true)).toBe('分布');
    expect(formatMetricUnit('count', true)).toBe('计数');
    expect(formatMetricUnit('custom_unknown', true)).toBe('custom_unknown');
    expect(formatRoleLabel('ontology_reviewer', true)).toBe('本体审核员');
    expect(formatRoleLabel('custom_role', true)).toBe('custom_role');

    cleanup();
    render(
      <div>
        <EvidenceGradePill grade="constitution_proved" chinese={true} />
        <EvidenceGradePill grade="certified_rule" chinese={true} />
        <EvidenceGradePill grade="empirical_estimate" chinese={true} />
        <EvidenceGradePill grade="constitution_proved" chinese={false} />
        <EvidenceGradePill grade="certified_rule" chinese={false} />
        <EvidenceGradePill grade="empirical_estimate" chinese={false} />
      </div>,
    );
    expect(screen.getByText('宪法已证')).toBeTruthy();
    expect(screen.getByText('已认证规则')).toBeTruthy();
    expect(screen.getByText('经验参考')).toBeTruthy();
    expect(screen.getByText('Constitution Proved')).toBeTruthy();
    expect(screen.getByText('Certified Rule')).toBeTruthy();
    expect(screen.getByText('Empirical Estimate')).toBeTruthy();
  });

  it('follows nextOffset pagination in listLockedNodes so entities locked on later pages show the locked badge and caps at MAX_LOCKED_NODE_PAGES', async () => {
    const entityId = '550e8400-e29b-41d4-a716-446655440301';
    const page1Lock: LockedNode = {
      id: 'lock-p1',
      target_kind: 'entity',
      target_key: '550e8400-e29b-41d4-a716-446655440999',
      lock_reason: 'Other entity freeze',
      locked_by: 'admin-u1',
      locked_at: '2026-12-10T00:00:00.000Z',
      active: true,
      lock_version: 0,
    };
    const page2Lock: LockedNode = {
      id: 'lock-p2',
      target_kind: 'entity',
      target_key: entityId,
      lock_reason: 'Second page freeze',
      locked_by: 'admin-u1',
      locked_at: '2026-12-10T00:00:00.000Z',
      active: true,
      lock_version: 2,
    };
    const lockQueries: Array<Record<string, unknown>> = [];
    const api: WorkbenchApi = {
      call: async <T,>(action: string, input?: object) => {
        if (action === 'session') return { actor: { id: 'u-1', roles: ['ontology_reader'] }, confirmationRequired: false } as T;
        if (action === 'listEntities') {
          return {
            items: [{
              id: 'row-p2',
              entity_id: entityId,
              entity_type: 'product_model',
              canonical_code: 'MOD-P2',
              display_name: 'Paged Locked Entity',
              owner_line: 'Line P',
              status: 'active',
              attrs_json: {},
              valid_at: '2026-01-01T00:00:00.000Z',
              invalid_at: null,
              created_at: '2026-01-01T00:00:00.000Z',
              expired_at: null,
              provenance_json: {},
              lock_version: 0,
            }],
            total: 1,
            nextOffset: null,
          } as T;
        }
        if (action === 'listLockedNodes') {
          const query = (input ?? {}) as Record<string, unknown>;
          lockQueries.push(query);
          if (!query.offset) return { items: [page1Lock], nextOffset: 50 } as T;
          if (query.offset === 50) return { items: [page2Lock], nextOffset: null } as T;
          return { items: [], nextOffset: null } as T;
        }
        return { items: [], total: 0, nextOffset: null } as T;
      },
    };

    render(<MemoryRouter initialEntries={['/platform']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    expect(await screen.findByText('Paged Locked Entity')).toBeTruthy();
    expect(await screen.findByText('已锁定')).toBeTruthy();
    expect(lockQueries).toEqual([
      { target_kind: 'entity', active: true },
      { target_kind: 'entity', active: true, offset: 50 },
    ]);

    // Safety cap: stop after MAX_LOCKED_NODE_PAGES even if server keeps returning advancing nextOffset
    let infiniteCalls = 0;
    const endlessApi: WorkbenchApi = {
      call: async <T,>(_action: string, input?: object) => {
        infiniteCalls += 1;
        const offset = Number((input as { offset?: number } | undefined)?.offset ?? 0);
        return {
          items: [{
            id: `lock-${infiniteCalls}`,
            target_kind: 'metric',
            target_key: `metric_${infiniteCalls}`,
            lock_reason: 'cap test',
            locked_by: 'admin-u1',
            locked_at: '2026-12-10T00:00:00.000Z',
            active: true,
            lock_version: 0,
          }],
          nextOffset: offset + 1,
        } as T;
      },
    };
    const capped = await listAllLockedNodes(endlessApi, { target_kind: 'metric', active: true });
    expect(infiniteCalls).toBe(MAX_LOCKED_NODE_PAGES);
    expect(capped.items).toHaveLength(MAX_LOCKED_NODE_PAGES);
  });

  it('uses semantic CSS theme tokens with zero hardcoded hex colors or white backgrounds in styles.css', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/client/styles.css'), 'utf8');
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/background(?:-color)?\s*:\s*white\b/i);
    for (const token of ['var(--card', 'var(--background', 'var(--popover', 'var(--muted', 'var(--foreground', 'var(--muted-foreground', 'var(--border']) {
      expect(css).toContain(token);
    }
    expect(css).toMatch(/html\.dark\s+\.cry-ont-root|\.dark\s+\.cry-ont-root/);
  });

  it('enforces unified table typography in styles.css and renders non-status table categories as plain text', async () => {
    const css = readFileSync(resolve(process.cwd(), 'src/client/styles.css'), 'utf8');
    const rootBlock = css.match(/\.cry-ont-root\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rootBlock).not.toContain('system-ui');

    const rowBtnBlock = css.match(/\.cry-ont-root\s+\.ont-row-button\s*\{[^}]*\}/)?.[0] ?? '';
    expect(rowBtnBlock).not.toContain('overflow-wrap: anywhere');
    expect(rowBtnBlock).toContain('overflow-wrap: normal');

    const monoBlock = css.match(/\.cry-ont-root\s+\.ont-mono\s*\{[^}]*\}/)?.[0] ?? '';
    expect(monoBlock).not.toMatch(/font-family\s*:/);
    expect(monoBlock).not.toMatch(/font-size\s*:\s*12px/);
    expect(monoBlock).toContain('font-variant-numeric: tabular-nums');
    expect(monoBlock).toContain('text-overflow: ellipsis');

    const mutedBlock = css.match(/\.cry-ont-root\s+\.ont-muted\s*\{[^}]*\}/)?.[0] ?? '';
    expect(mutedBlock).not.toMatch(/font-size\s*:\s*12px/);

    // Entity relation graph node styles stay intact
    expect(css).toMatch(/\.cry-ont-root\s+\.ont-graph-node\s*\{/);

    const api: WorkbenchApi = {
      call: async <T,>(action: string) => {
        if (action === 'session') return { actor: { id: 'steward-u2', roles: ['ontology_steward'] }, confirmationRequired: false } as T;
        if (action === 'listDrafts') return { items: [sampleDraft], nextOffset: null } as T;
        if (action === 'listMetrics') return { items: [sampleMetric], nextOffset: null } as T;
        if (action === 'listLockedNodes') return { items: [], nextOffset: null } as T;
        if (action === 'searchKnowledge') return { entities: [], snippets: [modeledSnippet], metrics: [], nextOffset: null } as T;
        if (action === 'listKnowledgeHealth') return sampleHealth as T;
        if (action === 'listCrosswalk') {
          return {
            items: [{
              id: 'cw-1',
              urn: 'urn:plm:part:MOD-100',
              entity_id: '22222222-2222-4222-8222-222222222222',
              source_system: 'plm',
              native_id: 'MOD-100',
              is_primary: true,
            }],
            nextOffset: null,
          } as T;
        }
        return { items: [], nextOffset: null } as T;
      },
    };

    // Drafts table: domain is plain text, status uses StatusPill
    render(<MemoryRouter initialEntries={['/platform/drafts']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    const draftTable = await screen.findByRole('table', { name: '待审草稿队列' });
    expect(within(draftTable).getByText('commercial').closest('[data-slot="badge"]')).toBeNull();
    expect(draftTable.querySelectorAll('[data-slot="badge"]').length).toBe(0);
    expect(draftTable.querySelectorAll('[data-slot="status-pill"]').length).toBeGreaterThan(0);

    // Metrics table: domain and roles are plain text, status/grade use StatusPill
    cleanup();
    render(<MemoryRouter initialEntries={['/platform/metrics']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    const metricTable = await screen.findByRole('table', { name: '认证指标浏览器' });
    expect(within(metricTable).getByText('platform').closest('[data-slot="badge"]')).toBeNull();
    expect(within(metricTable).getByText('本体管理员').closest('[data-slot="badge"]')).toBeNull();
    expect(metricTable.querySelectorAll('[data-slot="badge"]').length).toBe(0);
    expect(metricTable.querySelectorAll('[data-slot="status-pill"]').length).toBeGreaterThan(0);

    // Crosswalk table: identity is plain text (no Badge)
    cleanup();
    render(<MemoryRouter initialEntries={['/platform/crosswalk']}><OntologyRoute api={api} locale="zh-CN" /></MemoryRouter>);
    const crosswalkTable = await screen.findByRole('table', { name: '实体映射台账' });
    expect(within(crosswalkTable).getByText('主记录').closest('[data-slot="badge"]')).toBeNull();
    expect(crosswalkTable.querySelectorAll('[data-slot="badge"]').length).toBe(0);
  });
});
