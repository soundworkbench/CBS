import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: unknown) => c,
}));

import { GTM_APPEALS_DIMENSION_LABELS } from '../src/shared/gtm/helpers';
import { LIFECYCLE_STAGE_LABELS } from '../src/client/product-hub/productHubApi';
import { listIpdIssues } from '../src/server/ipd-ops/issue-list';
import {
  classifyEscalationByDates,
  DEFAULT_ESCALATION_THRESHOLDS,
  loadEscalationThresholds,
} from '../src/server/collab-ops/escalation-service';
import {
  DEFAULT_IPD_TEMPLATE_KEY,
  IPD_STANDARD_PHASES,
  mapTemplateRow,
} from '../src/server/ipd/pmo-prereview-seed';
import { createMockDb } from './ipd-ops-fixture';

const PLUGIN_ROOT = path.resolve(__dirname, '..');

describe('Wave 2A P0 data-driven fixes', () => {
  it('1. updates GTM_APPEALS_DIMENSION_LABELS.performance to generic core performance wording', () => {
    expect(GTM_APPEALS_DIMENSION_LABELS.performance).toBe('P 核心性能指标 (Performance)');
  });

  it('2. distinguishes LIFECYCLE_STAGE_LABELS.eol from eos', () => {
    expect(LIFECYCLE_STAGE_LABELS.eos).toEqual({ label: '停产过渡', tone: 'warn' });
    expect(LIFECYCLE_STAGE_LABELS.eol).toEqual({ label: '已退市', tone: 'neutral' });
  });

  it('3. includes P3 in TestCaseLibraryTab PRIORITIES', () => {
    const src = fs.readFileSync(
      path.join(PLUGIN_ROOT, 'src/client/test-mgmt/TestCaseLibraryTab.tsx'),
      'utf8',
    );
    expect(src).toMatch(/const PRIORITIES:\s*readonly TestPriority\[\]\s*=\s*\['P0',\s*'P1',\s*'P2',\s*'P3'\]/);
  });

  it('4. preserves custom runtimeSettings(db).issue_source keys and counts in listIpdIssues', async () => {
    const db = createMockDb(['rd_admin_configs']);
    await db.getCollection('rd_admin_configs').model.create({
      module: 'issue_source',
      payload: [
        { option_code: 'hardware_dvt', label: '研发问题', tone: 'info', enabled: true },
        { option_code: 'supplier_iqc', label: '来料检问题', tone: 'warn', enabled: true },
      ],
    });
    await db.getCollection('rd_ipd_issues').model.create({
      issue_code: 'ISS-IQC-1',
      source_type: 'supplier_iqc',
      severity: 'S1',
      project_id: 'PRJ-W2A',
      title: '来料电容偏差',
      status: 'open',
      owner_name: '硬件工程师',
    });

    const res = await listIpdIssues(db, { projectId: 'PRJ-W2A' });
    expect(res.countsBySource.supplier_iqc).toBe(1);
    expect(res.countsBySource.hardware_dvt).toBe(0);
  });

  it('5. extracts escalation-policy with 90/30/7 compliance_cert defaults, rd_admin_configs override, and <600 lines in escalation-service.ts', async () => {
    const serviceLines = fs
      .readFileSync(path.join(PLUGIN_ROOT, 'src/server/collab-ops/escalation-service.ts'), 'utf8')
      .split(/\r?\n/).length;
    expect(serviceLines).toBeLessThan(600);

    expect(DEFAULT_ESCALATION_THRESHOLDS).toEqual({
      task: { warningDays: 3, overdueDays: 1, escalationDays: 3 },
      issue: { warningDays: 3, overdueDays: 1, escalationDays: 3 },
      review_node: { warningDays: 3, overdueDays: 1, escalationDays: 3 },
      compliance_cert: { warningDays: 90, overdueDays: 30, escalationDays: 7 },
    });

    expect(classifyEscalationByDates('2027-03-11', '2026-12-10', 'compliance_cert')).toBeNull();
    expect(classifyEscalationByDates('2027-03-10', '2026-12-10', 'compliance_cert')?.level).toBe('L1_soon');
    expect(classifyEscalationByDates('2027-01-09', '2026-12-10', 'compliance_cert')?.level).toBe('L2_overdue');
    expect(classifyEscalationByDates('2026-12-17', '2026-12-10', 'compliance_cert')?.level).toBe('L3_manager');

    expect(classifyEscalationByDates('2026-12-13', '2026-12-10', 'task')?.level).toBe('L1_soon');
    expect(classifyEscalationByDates('2026-12-09', '2026-12-10', 'task')?.level).toBe('L2_overdue');
    expect(classifyEscalationByDates('2026-12-06', '2026-12-10', 'task')?.level).toBe('L3_manager');

    const db = createMockDb(['rd_admin_configs']);
    await db.getCollection('rd_admin_configs').model.create({
      module: 'escalation_policy',
      payload: {
        compliance_cert: { warningDays: 120, overdueDays: 60, escalationDays: 15 },
      },
    });
    const loaded = await loadEscalationThresholds(db);
    expect(loaded.compliance_cert).toEqual({ warningDays: 120, overdueDays: 60, escalationDays: 15 });
    expect(loaded.task).toEqual(DEFAULT_ESCALATION_THRESHOLDS.task);
  });

  it('6. mapTemplateRow preserves guardrails_json unpacking and faithfully returns custom phases_json while upgrading legacy 6-stage seeds', () => {
    const legacySix = [
      { key: 'charter', label: '立项', order: 1 },
      { key: 'concept', label: '概念', order: 2 },
      { key: 'plan', label: '计划', order: 3 },
      { key: 'develop', label: '开发', order: 4 },
      { key: 'verify', label: '验证', order: 5 },
      { key: 'release', label: '发布', order: 6 },
    ];
    const upgraded = mapTemplateRow({
      template_key: DEFAULT_IPD_TEMPLATE_KEY,
      phases_json: legacySix,
      guardrails_json: [],
    });
    expect(upgraded.phases).toEqual(IPD_STANDARD_PHASES);

    const emptyFallback = mapTemplateRow({
      template_key: DEFAULT_IPD_TEMPLATE_KEY,
      phases_json: [],
      guardrails_json: [],
    });
    expect(emptyFallback.phases).toEqual(IPD_STANDARD_PHASES);

    const customPhases = [
      { key: 'discover', label: '探索', order: 1 },
      { key: 'build', label: '研制', order: 2 },
      { key: 'launch', label: '上市', order: 3 },
    ];
    const unmanagedCustom = mapTemplateRow({
      template_key: DEFAULT_IPD_TEMPLATE_KEY,
      phases_json: customPhases,
      guardrails_json: [],
    });
    expect(unmanagedCustom.phases).toEqual(customPhases);

    const managedCustom = mapTemplateRow({
      template_key: DEFAULT_IPD_TEMPLATE_KEY,
      phases_json: customPhases,
      guardrails_json: {
        guardrails: [{ code: 'G1', name: '规则1', severity: 'block', description: '说明' }],
        maxRegularFailBeforeBlock: 5,
        lockVersion: 3,
      },
    });
    expect(managedCustom.phases).toEqual(customPhases);
    expect(managedCustom.guardrails).toHaveLength(1);
    expect(managedCustom.maxRegularFailBeforeBlock).toBe(5);
    expect(managedCustom.lockVersion).toBe(3);
  });
});
