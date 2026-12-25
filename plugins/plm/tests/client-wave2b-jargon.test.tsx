// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CadPilotTab } from '../src/client/wave4-readiness/CadPilotTab';
import { SapWritebackTab } from '../src/client/wave4-readiness/SapWritebackTab';
import { EscalationCenterPanel } from '../src/client/collab-ops/EscalationCenterPanel';
import { FeishuApprovalLogPanel } from '../src/client/defect-feishu/FeishuApprovalLogPanel';
import { BomRollupPanel } from '../src/client/bom-rollup/BomRollupPanel';
import { ExGuardLockModal } from '../src/client/bom-substitute/ExGuardLockModal';
import { MassReplaceSection } from '../src/client/ecn-impact/MassReplaceSection';
import { ParametricSearchPanel } from '../src/client/parametric-lib/ParametricSearchPanel';
import { PartBulkImportModal } from '../src/client/part-master/PartBulkImportModal';
import type { SapWritebackStagingRecord } from '../src/shared/wave4-readiness';
import type { FeishuApprovalCardListResponse } from '../src/shared/defect-feishu';
import type { MassReplaceJobRecord } from '../src/shared/ecn-impact';

afterEach(cleanup);

const jargon = /\b(?:READ_ONLY_DRYRUN|dry[_-]run|sap_live|rd_builder|plm_admin|doc_control|admin|rd_plm_draft_bom_rows|v_plm_ecad_parts|locked|released|SoD|sap_code|resistor_smd|ex_proof_cdf|explicit_dry_run|approved_for_dryrun|LIVE=false)\b|干跑|落库|冒烟|"(?:schema|config|payload|reason)"\s*:/i;

function checkCopy(...expected: string[]) {
  const text = document.body.textContent ?? '';
  for (const phrase of expected) expect(text).toContain(phrase);
  expect(text).not.toMatch(jargon);
  for (const element of document.querySelectorAll('[placeholder],[title],[aria-label]')) {
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      expect(element.getAttribute(attr) ?? '').not.toMatch(jargon);
    }
  }
}

describe('业务文案静态检查', () => {
  it.each([
    'wave4-readiness/CadPilotTab', 'wave4-readiness/SapWritebackTab',
    'collab-ops/EscalationCenterPanel', 'defect-feishu/FeishuApprovalLogPanel',
    'bom-rollup/BomRollupPanel', 'bom-substitute/ExGuardLockModal',
    'ecn-impact/MassReplaceSection', 'parametric-lib/ParametricSearchPanel',
    'part-master/PartBulkImportModal',
  ])('%s 不在界面上直接输出状态码或序列化对象', (file) => {
    const source = readFileSync(resolve(__dirname, '../src/client/' + file + '.tsx'), 'utf8');
    expect(source).not.toMatch(/\{\s*JSON\.stringify\s*\(/);
    // Check only literal copy. Request parameters, comparisons and option values retain their codes.
    for (const match of source.matchAll(/(?:label:\s*|(?:aria-label|title|placeholder)=)['"]([^'"\n]+)['"]|>([^<>{}\n]+)</g)) {
      expect(match[1] ?? match[2]).not.toMatch(jargon);
    }
  });
});

it('工位验收显示检查项目、待复核人和权限说明', async () => {
  render(<CadPilotTab loading={false} error={null} toolFilter="ALL" statusFilter="ALL"
    onToolFilterChange={vi.fn()} onStatusFilterChange={vi.fn()} onRefresh={vi.fn()}
    onRegister={vi.fn()} onToggleVerify={vi.fn()} dashboard={{
      total: 1, coveredToolsCount: 0, totalToolsCount: 4, coverageRate: 0,
      permissions: { canVerifyCadPilot: false, currentUserId: 1 },
      toolCoverage: [{ cad_tool: 'orcad_cis', label: 'orcad_cis', integrationMode: 'ecad_sql_view',
        totalAgents: 1, onlineAgents: 1, verifiedAgents: 0, offlineAgents: 0, covered: false }],
      rows: [{ id: 1, agent_code: 'CAD-1', cad_tool: 'orcad_cis', workstation_alias: '工位一',
        os_version: '', cad_version: '', plugin_version: '', db_view_verified: false,
        checkin_smoke_passed: false, reported_db_view_ok: true, reported_checkin_smoke_ok: false,
        registered_by_user_id: null, registered_by_name: '', verified_by_user_id: null, verified_by_name: null,
        status: 'online', last_heartbeat_at: null, notes: '', lock_version: 1, created_at: null, updated_at: null }],
    }} />);
  await screen.findByText(/待系统管理员或平台管理员复核/);
  await screen.findByText(/仅系统管理员或平台管理员可验收/);
  checkCopy('只读访问元器件库', '待系统管理员或平台管理员复核', '仅系统管理员或平台管理员可验收');
});

it('SAP 预演说明只读范围、审批限制及角色，提交仍使用接口字段', async () => {
  const record: SapWritebackStagingRecord = {
    id: 1, staging_code: 'SAP-1', operation_type: 'create_material', target_sap_code: 'M1',
    payload_json: {}, validation_errors_json: [], status: 'validated',
    dry_run_diff_json: { mode: 'READ_ONLY_DRYRUN', sapLiveWriteEnabled: false, sapOutboundHttpCalls: 0,
      targetSapCode: 'M1', operationType: 'create_material', partExistsInLocalPlm: false,
      localPartLifecycle: null, fieldDiffs: [], bomDiffs: [], summary: '预检通过', simulatedAt: '' },
    submitted_by_user_id: 3, submitted_by_name: 'doc_control', approved_by_user_id: null,
    approved_by_name: null, lock_version: 1, created_at: null, updated_at: null,
  };
  const onCreate = vi.fn().mockResolvedValue(undefined);
  render(<SapWritebackTab loading={false} error={null} searchQ="" statusFilter="ALL" opFilter="ALL"
    onSearchQChange={vi.fn()} onStatusFilterChange={vi.fn()} onOpFilterChange={vi.fn()} onRefresh={vi.fn()}
    onCreate={onCreate} onRevalidate={vi.fn()} onApprove={vi.fn()} onDryRun={vi.fn()} data={{
      rows: [record, { ...record, id: 2, status: 'approved_for_dryrun', approved_by_name: 'admin' }], total: 2,
      countsByStatus: { draft: 0, validated: 1, approved_for_dryrun: 1, dryrun_passed: 0, blocked: 0 },
      permissions: { currentUserId: 1, canApproveSapWriteback: false, canExecuteDryRun: false },
      sapReadOnlyGuard: { mode: 'READ_ONLY_DRYRUN', liveWriteEnabled: false, bannerText: 'READ_ONLY_DRYRUN' },
    }} />);
  await screen.findAllByText(/文控管理员/);
  await screen.findByText(/平台管理员可执行预演/);
  checkCopy('不会修改 SAP 正式数据', '文控管理员', '平台管理员可审批', '平台管理员可执行预演');
  fireEvent.click(screen.getByText('新建只读预演单'));
  checkCopy('预检并提交');
  fireEvent.click(screen.getByText('预检并提交'));
  await waitFor(() => expect(onCreate).toHaveBeenCalledWith(expect.objectContaining({
    operation_type: 'create_material', payload_json: expect.objectContaining({ product_type: 'HALB' }),
  })));
});

it('催办预览只展示业务内容，不回显投递配置和去重键', async () => {
  render(<EscalationCenterPanel initialData={{
    total: 1, page: 1, pageSize: 10, hasMore: false,
    policySnapshot: { modeLabel: '干跑 (LIVE=false)', liveEnabled: false, allowAll: false, allowlistCount: 0, safeDefaultActive: true },
    deliveryBreakdown: { dry_run: 1, blocked_non_allowlist: 0, allowlist_sent: 0, live_sent: 0 },
    levelBreakdown: { L1_soon: 0, L2_overdue: 1, L3_manager: 0 },
    items: [{ id: 1, dedupeKey: 'dry_run', entityType: 'task', entityId: 'T1', escalationLevel: 'L2_overdue',
      recipientName: 'doc_control', recipientOpenId: null, deepLink: '#T1', deliveryMode: 'dry_run',
      payload: { entityTitle: '核对图纸', overdueDays: 2, dueDate: '2031-01-01', reason: 'dry_run', card: { schema: '2.0' } },
      createdAt: '2031-01-03' }],
  }} />);
  fireEvent.click(await screen.findByTestId('escalation-preview-toggle-1'));
  expect(screen.getByTestId('escalation-card-preview-1').textContent).toContain('核对图纸');
  checkCopy('已逾期 2 天', '文控管理员', '仅预览，未发送');
});

it('飞书审批记录和新建测试卡片都使用中文预览，仍请求模拟发送', async () => {
  const data: FeishuApprovalCardListResponse = {
    total: 1, pendingCount: 1, approvedCount: 0, rejectedCount: 0, dryRunCount: 1,
    items: [{ id: 1, cardToken: 'CARD-1', targetType: 'plm_ecr', targetId: 'ECR-1', title: '图纸变更',
      approverUserId: null, approverOpenId: null, status: 'pending', decisionComment: null, decidedAt: null,
      decidedByName: null, deliveryMode: 'dry_run', lockVersion: 1, createdAt: '', updatedAt: '' }],
  };
  const dispatch = vi.fn().mockResolvedValue({ card: data.items[0], safetyGateReason: 'explicit_dry_run',
    cardPreview: { schema: '2.0', header: { title: { content: '干跑' }, subtitle: { content: 'dry_run' } } } });
  render(<FeishuApprovalLogPanel initialData={data} onFetchCards={vi.fn().mockResolvedValue(data)} onDispatchCard={dispatch} />);
  fireEvent.click(await screen.findByTestId('feishu-preview-btn-CARD-1'));
  expect(screen.getByTestId('feishu-dryrun-preview').textContent).toContain('图纸变更');
  checkCopy('审批状态：待审批', '仅预览，未发送');
  fireEvent.click(screen.getByTestId('feishu-toggle-test-form-btn'));
  checkCopy('不会发送给审批人');
  fireEvent.submit(screen.getByTestId('feishu-dispatch-form'));
  await screen.findByTestId('feishu-feedback-banner');
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ requestedMode: 'dry_run' }));
  checkCopy('测试卡片仅供预览');
});

it('只读成本视图说明可维护基线的角色', async () => {
  const api = {
    calculateRollup: vi.fn().mockResolvedValue({
      can_manage_costs: false, heatmap_items: [], top_cost_contributors: [],
      summary: { product_sap_code: 'M1', product_name: '测试整机', cost_redacted_reason: 'role_restricted_exact_cost',
        cost_variance_band: 'unbaselined', cost_variance_pct: null, eol_part_count: 0, single_source_count: 0 },
    }),
    listBomCostTargets: vi.fn().mockResolvedValue({ items: [] }), saveSnapshot: vi.fn(),
    upsertBomCostTarget: vi.fn(), listPartTargetCosts: vi.fn(), upsertPartTargetCost: vi.fn(),
  };
  render(<BomRollupPanel api={api} initialProductSapCode="M1" />);
  await screen.findByTestId('bom-rollup-kpi-grid');
  checkCopy('当前为研发只读视图', '系统管理员、平台管理员或 PLM 管理员');
});

it('防爆禁替锁显示中文状态并保留锁定枚举', async () => {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(<ExGuardLockModal open defaultPartSapCode="M1" onSubmit={onSubmit} onClose={vi.fn()} />);
  checkCopy('禁替锁定中', '系统管理员、平台管理员或 PLM 管理员');
  fireEvent.click(screen.getByText('保存防爆锁配置'));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
    status: 'locked', guard_type: 'ex_proof_cdf',
  })));
});

it('批量替料说明正式清单保护范围、拦截类型和操作人', async () => {
  const job: MassReplaceJobRecord = {
    id: 1, job_code: 'J1', ecn_no: null, old_sap_code: 'A', new_sap_code: 'B', target_parents_json: ['M1'],
    ex_blocked_parents_json: [], applied_parents_json: [], status: 'previewed', actor_user_id: null,
    actor_name: 'plm_admin', created_at: '',
  };
  render(<MassReplaceSection jobs={[job]} lastExecution={null} previewLoading={false} executeLoading={false}
    onFormChange={vi.fn()} onRunPreview={vi.fn()} onRunExecute={vi.fn()}
    form={{ old_sap_code: 'A', new_sap_code: 'B', ecn_no: '', target_parents_text: '',
      apply_to_draft_eboms: true, apply_to_local_substitutes: true }}
    preview={{ job, old_sap_code: 'A', new_sap_code: 'B', ecn_no: null, ecn_valid_for_override: false,
      ecn_validation_note: null, target_parents: ['M1'], eligible_parents: [], sap_live_protected_note: 'sap_live',
      ex_blocked_parents: [{ parent_sap_code: 'M1', parent_name: null, guard_source: 'explicit_lock',
        guard_type: 'ex_proof_cdf', cert_no: null, lock_ids: [1], allow_ecn_override: false, reason: '禁止替代' }],
    }} />);
  await screen.findByText('PLM 管理员');
  checkCopy('不会修改 SAP 正式物料清单', '防爆 CDF 关键件', 'PLM 管理员');
});

it('按中文分类预览参数，区分预检和保存', async () => {
  const batchAutoParse = vi.fn().mockImplementation(async ({ mode }) => ({
    mode, scanned_count: 1, matched_parts_count: 1, created_params_count: 2,
    updated_params_count: 0, skipped_manual_count: 1,
  }));
  const api = {
    batchAutoParse, listTemplates: vi.fn(), getPartParams: vi.fn(), savePartParams: vi.fn(),
    autoParsePart: vi.fn(), lookupExternalCatalog: vi.fn(),
    getCategoryTree: vi.fn().mockResolvedValue({ groups: [{ parent_group: 'passive', group_label: '无源器件',
      categories: [{ category_code: 'resistor_smd', category_name: '贴片电阻', part_count: 1 }] }] }),
    searchParts: vi.fn().mockResolvedValue({ templates: [], rows: [], total: 0 }),
  };
  render(<ParametricSearchPanel api={api} />);
  await screen.findByText(/选型库 · 贴片电阻/);
  fireEvent.click(screen.getByTestId('btn-batch-parse-dry-run'));
  await screen.findByText(/仅预览，未保存/);
  checkCopy('预计新增 2 项');
  expect(batchAutoParse).toHaveBeenCalledWith(expect.objectContaining({ mode: 'dry_run' }));
  fireEvent.click(screen.getByTestId('btn-batch-parse-apply'));
  await screen.findByText(/已写入参数库/);
  expect(batchAutoParse).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'apply' }));
  checkCopy('已新增 2 项');
});

it('中文表头仍按 SAP 料号匹配，预检以中文展示责任角色', async () => {
  const onBulkEnrich = vi.fn().mockResolvedValue({
    matchedCount: 1, unchangedCount: 0, notFoundCodes: [], errorCount: 0, errors: [],
    previews: [{ rowIndex: 2, sap_code: 'M1', status: 'matched',
      diff: [{ field: 'owner_name', before: 'rd_builder', after: 'doc_control' }] }],
  });
  render(<PartBulkImportModal open onClose={vi.fn()} onBulkEnrich={onBulkEnrich} />);
  checkCopy('按 SAP 料号精确匹配', '开始预检（不保存）');
  fireEvent.change(screen.getByLabelText(/或直接粘贴/), { target: { value: 'SAP 料号,责任角色\nM1,文控管理员' } });
  fireEvent.click(screen.getByText('开始预检（不保存）'));
  await screen.findByText(/确认导入/);
  expect(onBulkEnrich).toHaveBeenCalledWith(expect.objectContaining({
    dryRun: true, rows: [expect.objectContaining({ sap_code: 'M1', owner_name: '文控管理员' })],
  }));
  checkCopy('系统管理员 → 文控管理员');
});
