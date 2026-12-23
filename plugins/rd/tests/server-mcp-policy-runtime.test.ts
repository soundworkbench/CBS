import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { configCollections } from '../src/server/admin-config/collections';
import { defaultPolicies } from '../src/server/admin-config/policies';
import { rdAiPrereviewRunsCollection } from '../src/server/ai-prereview/collections';
import { runAiPrereviewAudit } from '../src/server/ai-prereview/prereview-auditor';
import { resolveNodeDeliverables, templateDeliverables } from '../src/server/ipd/node-deliverables';
import { BUILTIN_IPD_TEMPLATES } from '../src/server/ipd/pmo-prereview-seed';
import {
  computeMcpCapabilitiesFromRoles,
  createPersonalMcpKey,
  getMcpToolByName,
  handleMcpProtocolRequest,
  loadRuntimeMcpRolePolicy,
  rdMcpApiKeysCollection,
  rdMcpAuditLogsCollection,
} from '../src/server/mcp';
import { evaluateMcpRolePolicyAccess, loadRuntimeAiPrereviewPolicy } from '../src/server/mcp/tools/ipd-agent';
import type { IpdTemplate } from '../src/shared/ipd/types';
import { createSchemaEnforcingMockDb } from './server-ipd-engine-test-helpers';

vi.mock('@nocobase/database', () => ({ defineCollection: (value: unknown) => value }));
vi.mock('@nocobase/server', () => ({ Plugin: class {} }));

const node = { project_id: 'P1', node_key: 'node_3_10' };

function actor(roles: string[]) {
  return {
    keyId: 'fixture-key',
    keyPrefix: '',
    keyName: 'fixture',
    userId: '7',
    numericUserId: 7,
    displayName: '测试成员',
    roles,
    ...computeMcpCapabilitiesFromRoles(roles, true),
  };
}

async function setup() {
  const db = createSchemaEnforcingMockDb();
  for (const def of [...configCollections, rdMcpAuditLogsCollection, rdAiPrereviewRunsCollection]) {
    db.collection(def);
  }
  const model = (name: string) => db.getCollection(name).model;
  await model('rd_projects').create({
    work_item_id: 'P1',
    name: '策略测试项目',
    template_key: 'tpl_ipd_pdp_v1',
    source: 'native',
    planning_product_code: 'MAT-100',
    line_name: '甲线',
    project_members: [{ userId: '7' }],
  });
  await model('rd_workflow_nodes').create({
    project_work_item_id: 'P1',
    node_key: 'node_3_10',
    status: 'doing',
    lock_version: 1,
    raw_json: { deliverables: ['总设文档'] },
  });
  await model('rd_prereview_checklists').create({
    project_work_item_id: 'P1',
    node_key: 'node_3_10',
    item_key: 'reg_01',
    title: '常规项 1',
    is_veto: false,
    verdict: 'pending',
    is_checked: false,
    sort_order: 1,
  });
  await model('rd_prereview_checklists').create({
    project_work_item_id: 'P1',
    node_key: 'node_3_10',
    item_key: 'reg_02',
    title: '常规项 2',
    is_veto: false,
    verdict: 'pending',
    is_checked: false,
    sort_order: 2,
  });
  await model('rd_prereview_checklists').create({
    project_work_item_id: 'P1',
    node_key: 'node_3_10',
    item_key: 'veto_01',
    title: '一票否决项 1',
    is_veto: true,
    verdict: 'pending',
    is_checked: false,
    sort_order: 3,
  });

  async function setConfig(module: string, payload: unknown) {
    const col = model('rd_admin_configs');
    const existing = await col.findOne({ where: { module } });
    if (existing) {
      await col.update({ payload, version: Number(existing.version ?? 1) + 1 }, { where: { module } });
    } else {
      await col.create({ module, version: 1, payload });
    }
  }

  async function call(name: string, args: Record<string, unknown>, roles = ['rd_pmo']) {
    const tool = getMcpToolByName(name)!;
    const result = await tool.execute(db as unknown as Database, args, actor(roles), new AbortController().signal);
    return result.data as Record<string, any>;
  }

  return { db, model, setConfig, call };
}

describe('B2 运行时读库策略生效（AI 自动预勾 / MCP 角色矩阵 / 阻断阈值 / 库模板交付件）', () => {
  it('applies ipd_ai_prereview_policy (off / regular_pass_only / protectManualChecks / vetoAlwaysManual) live without restart', async () => {
    const { model, setConfig, call } = await setup();

    // 1. autoPrecheckMode === 'off' (including writebackMode === 'summary_only') blocks auto precheck while findings submit and deliverable upsert still work
    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      autoPrecheckMode: 'off',
      writebackMode: 'summary_only',
    });
    expect(await call('ipd_review_findings_submit', {
      ...node,
      run_id: 'run-0-summary-only',
      verdict_suggestion: 'ready',
      summary_markdown: '仅摘要回写模式预审意见',
      findings: [{ item_key: 'reg_01', verdict: 'pass', passed: true }],
    }, ['rd_ipd_agent'])).toMatchObject({ run_id: 'run-0-summary-only' });
    expect(await call('ipd_deliverable_upsert', {
      ...node,
      deliverable_name: '关闭预勾Agent起草件',
      content_markdown: 'Agent 起草交付件内容',
      status: 'draft',
    }, ['rd_ipd_agent'])).toMatchObject({ deliverable_name: '关闭预勾Agent起草件', status: 'draft' });
    await expect(call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-0-summary-only',
      item_key: 'reg_01',
      status: 'pass',
    }, ['rd_ipd_agent'])).rejects.toMatchObject({ code: 'AUTO_PRECHECK_DISABLED', status: 403 });

    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      autoPrecheckMode: 'off',
    });
    expect(await call('ipd_review_findings_submit', {
      ...node,
      run_id: 'run-1',
      verdict_suggestion: 'ready',
      summary_markdown: '预审通过',
      findings: [
        { item_key: 'reg_01', verdict: 'pass', passed: true },
        { item_key: 'reg_02', verdict: 'pass', passed: true },
        { item_key: 'veto_01', verdict: 'pass', passed: true },
      ],
    }, ['rd_pmo'])).toMatchObject({ run_id: 'run-1' });
    expect(await call('ipd_deliverable_upsert', {
      ...node,
      deliverable_name: '关闭预勾下的交付件',
      content_markdown: '交付件内容',
      status: 'draft',
    }, ['rd_pmo'])).toMatchObject({ deliverable_name: '关闭预勾下的交付件', status: 'draft' });
    await expect(call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-1',
      item_key: 'reg_01',
      status: 'pass',
    }, ['rd_pmo'])).rejects.toMatchObject({ code: 'AUTO_PRECHECK_DISABLED', status: 403 });

    // 2. Switch live to regular_pass_only -> regular item succeeds, veto item still forbidden
    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      autoPrecheckMode: 'regular_pass_only',
      vetoAlwaysManual: true,
      protectManualChecks: true,
    });
    const regularRes = await call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-1',
      item_key: 'reg_01',
      status: 'pass',
    }, ['rd_pmo']);
    expect(regularRes.updated_count).toBe(1);
    await expect(call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-1',
      item_key: 'veto_01',
      status: 'pass',
    }, ['admin'])).rejects.toMatchObject({ code: 'VETO_ITEM_FORBIDDEN', status: 403 });

    // 3. Even if DB row tries autoPrecheckMode=include_veto with vetoAlwaysManual=true, veto is strictly blocked
    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      autoPrecheckMode: 'include_veto',
      vetoAlwaysManual: true,
    });
    await expect(call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-1',
      item_key: 'veto_01',
      status: 'pass',
    }, ['admin'])).rejects.toMatchObject({ code: 'VETO_ITEM_FORBIDDEN', status: 403 });

    // 4. Only when autoPrecheckMode=include_veto AND vetoAlwaysManual=false can veto item be prechecked
    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      autoPrecheckMode: 'include_veto',
      vetoAlwaysManual: false,
    });
    const vetoRes = await call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-1',
      item_key: 'veto_01',
      status: 'pass',
    }, ['admin']);
    expect(vetoRes.updated_count).toBe(1);

    // 5. protectManualChecks=true blocks overwriting human-checked item; false allows update
    await model('rd_prereview_checklists').update(
      { verdict: 'fail', is_checked: false, checked_by_role: 'rd_pmo', checked_by_user_id: '9', checked_at: new Date() },
      { where: { project_work_item_id: 'P1', node_key: 'node_3_10', item_key: 'reg_02' } },
    );
    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      autoPrecheckMode: 'regular_pass_only',
      protectManualChecks: true,
    });
    await expect(call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-1',
      item_key: 'reg_02',
      status: 'pass',
    }, ['rd_pmo'])).rejects.toMatchObject({ code: 'HUMAN_DECISION_PROTECTED', status: 409 });

    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      autoPrecheckMode: 'regular_pass_only',
      protectManualChecks: false,
    });
    const overrideRes = await call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-1',
      item_key: 'reg_02',
      status: 'pass',
    }, ['rd_pmo']);
    expect(overrideRes.updated_count).toBe(1);
  });

  it('enforces mcp_role_policy toolGroupRoles, allowPersonalKeyDirectWrite, ipd_agent scope, and never-write bottom-line live', async () => {
    const { setConfig, call } = await setup();
    const basePolicy = defaultPolicies().mcp_role_policy;

    // 1. Grant rd_member prereview_write_tools and revoke rd_pmo live
    await setConfig('mcp_role_policy', {
      ...basePolicy,
      toolGroupRoles: {
        ...basePolicy.toolGroupRoles,
        prereview_write_tools: ['admin', 'root', 'rd_builder', 'rd_member'],
      },
    });
    expect(await call('ipd_review_findings_submit', {
      ...node,
      run_id: 'run-member-granted',
      verdict_suggestion: 'ready',
      summary_markdown: '成员动态获权回写',
      findings: [],
    }, ['rd_member'])).toMatchObject({ run_id: 'run-member-granted' });
    await expect(call('ipd_review_findings_submit', {
      ...node,
      run_id: 'run-pmo-revoked',
      verdict_suggestion: 'ready',
      summary_markdown: '已回收角色',
      findings: [],
    }, ['rd_pmo'])).rejects.toMatchObject({ status: 403 });

    // 2. allowPersonalKeyDirectWrite=false keeps original personal-key write boundary for non-standard role;
    //    allowPersonalKeyDirectWrite=true allows it when in draft_write_tools
    await setConfig('mcp_role_policy', {
      allowPersonalKeyDirectWrite: false,
      toolGroupRoles: {
        ...basePolicy.toolGroupRoles,
        draft_write_tools: ['admin', 'root', 'rd_builder', 'rd_specialist'],
      },
    });
    const draftArgs = { ...node, deliverable_name: '方案初稿', content_markdown: '初稿内容', status: 'draft' };
    await expect(call('ipd_deliverable_upsert', draftArgs, ['rd_specialist'])).rejects.toMatchObject({ status: 403 });

    await setConfig('mcp_role_policy', {
      allowPersonalKeyDirectWrite: true,
      toolGroupRoles: {
        ...basePolicy.toolGroupRoles,
        draft_write_tools: ['admin', 'root', 'rd_builder', 'rd_specialist'],
      },
    });
    expect(await call('ipd_deliverable_upsert', draftArgs, ['rd_specialist']))
      .toMatchObject({ deliverable_name: '方案初稿', status: 'draft' });

    // 3. Hard bottom-line: rd_viewer / guest / anonymous NEVER allowed on write or governance tools
    for (const forbiddenRole of ['rd_viewer', 'guest', 'anonymous']) {
      await expect(call('ipd_deliverable_upsert', {
        ...node,
        deliverable_name: '越权稿',
        content_markdown: '禁止',
      }, [forbiddenRole])).rejects.toMatchObject({ status: 403 });
      const directCheck = evaluateMcpRolePolicyAccess(
        { name: 'ipd_deliverable_upsert', actionKind: 'write', accessTier: 'write' },
        actor([forbiddenRole]),
        {
          allowPersonalKeyDirectWrite: true,
          toolGroupRoles: {
            read_tools: [forbiddenRole],
            draft_write_tools: [forbiddenRole],
            prereview_write_tools: [forbiddenRole],
            governance_tools: [forbiddenRole],
          },
        },
      );
      expect(directCheck.allowed).toBe(false);
    }

    // 4. ipd_agent service key stays strictly within its minimal domain (denied on governance tool)
    await setConfig('mcp_role_policy', {
      allowPersonalKeyDirectWrite: true,
      toolGroupRoles: {
        ...basePolicy.toolGroupRoles,
        governance_tools: ['admin', 'root', 'rd_ipd_agent'],
      },
    });
    await expect(call('ipd_node_skill_upsert', {
      flow_template_code: 'tpl_ipd_pdp_v1',
      node_key: 'node_3_10',
      skill_kind: 'draft',
      skill_markdown: '越权治理',
    }, ['rd_ipd_agent'])).rejects.toMatchObject({ status: 403 });
  });

  it('fails closed on mcp_role_policy query errors instead of restoring revoked permissions', async () => {
    const { db, model, setConfig, call } = await setup();
    db.collection(rdMcpApiKeysCollection);
    db.collection({
      name: 'rolesUsers',
      fields: [
        { name: 'userId', type: 'integer' },
        { name: 'roleName', type: 'string' },
      ],
    });
    await model('rolesUsers').create({ userId: 7, roleName: 'rd_pmo' });

    // 1. When mcp_role_policy row is genuinely absent, configured=false and legacy fallback allows rd_pmo
    const unconfigured = await loadRuntimeMcpRolePolicy(db as unknown as Database);
    expect(unconfigured.configured).toBe(false);

    // 2. Revoke rd_pmo via mcp_role_policy
    const basePolicy = defaultPolicies().mcp_role_policy;
    await setConfig('mcp_role_policy', {
      ...basePolicy,
      toolGroupRoles: {
        ...basePolicy.toolGroupRoles,
        prereview_write_tools: ['admin', 'root', 'rd_builder'],
      },
    });
    const configuredState = await loadRuntimeMcpRolePolicy(db as unknown as Database);
    expect(configuredState.configured).toBe(true);
    await expect(call('ipd_review_findings_submit', {
      ...node,
      run_id: 'run-pmo-revoked-normal',
      verdict_suggestion: 'ready',
      summary_markdown: '已撤权',
      findings: [],
    }, ['rd_pmo'])).rejects.toMatchObject({ status: 403 });

    // 3. Missing-table error (42P01) still distinguishes unmigrated storage from query failure
    const configModel = model('rd_admin_configs') as {
      findOne: (...args: any[]) => Promise<any>;
      findAll: (...args: any[]) => Promise<any>;
    };
    const origFindOne = configModel.findOne.bind(configModel);
    const origFindAll = configModel.findAll.bind(configModel);
    configModel.findOne = async () => {
      const err = new Error('relation "rd_admin_configs" does not exist') as Error & { code?: string };
      err.code = '42P01';
      throw err;
    };
    expect((await loadRuntimeMcpRolePolicy(db as unknown as Database)).configured).toBe(false);

    // 4. Real query error on existence check MUST fail closed in both execution layer and protocol layer
    configModel.findOne = async () => {
      throw new Error('database connection reset');
    };
    await expect(loadRuntimeMcpRolePolicy(db as unknown as Database)).rejects.toMatchObject({
      code: 'MCP_POLICY_LOAD_FAILED',
      status: 503,
    });
    await expect(call('ipd_review_findings_submit', {
      ...node,
      run_id: 'run-pmo-revoked-db-err',
      verdict_suggestion: 'ready',
      summary_markdown: '查询异常不得回退放行',
      findings: [],
    }, ['rd_pmo'])).rejects.toMatchObject({
      code: 'MCP_POLICY_LOAD_FAILED',
      status: 503,
    });
    await expect(call('ipd_prereview_checklist_toggle', {
      ...node,
      item_key: 'reg_01',
      status: 'pass',
    }, ['rd_pmo'])).rejects.toMatchObject({
      code: 'MCP_POLICY_LOAD_FAILED',
      status: 503,
    });
    const reg01AfterRoleErr = await model('rd_prereview_checklists').findOne({
      where: { project_work_item_id: 'P1', node_key: 'node_3_10', item_key: 'reg_01' },
    });
    expect(reg01AfterRoleErr.is_checked).toBe(false);
    expect(reg01AfterRoleErr.verdict).toBe('pending');

    // Protocol layer (tools/call and tools/list) must also fail closed with 503 MCP_POLICY_LOAD_FAILED
    const createdKey = await createPersonalMcpKey(
      db as unknown as Database,
      '7',
      { name: 'pmo-policy-fail-closed-key', ttlDays: 30 },
    );
    const makeCtx = (body: Record<string, unknown>) => ({
      method: 'POST',
      request: {
        method: 'POST',
        headers: { authorization: `Bearer ${createdKey.token}` },
        body,
      },
      headers: { authorization: `Bearer ${createdKey.token}` },
      query: {},
      status: 200,
      body: undefined as any,
      set: vi.fn(),
    });

    const callCtx = makeCtx({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'ipd_review_findings_submit',
        arguments: {
          ...node,
          run_id: 'run-pmo-protocol-db-err',
          verdict_suggestion: 'ready',
          summary_markdown: '协议层查询异常不得越权',
          findings: [],
        },
      },
    });
    await handleMcpProtocolRequest(callCtx as any, db as unknown as Database);
    expect(callCtx.status).toBe(503);
    expect(callCtx.body?.error?.data?.code).toBe('MCP_POLICY_LOAD_FAILED');

    const listCtx = makeCtx({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });
    await handleMcpProtocolRequest(listCtx as any, db as unknown as Database);
    expect(listCtx.status).toBe(503);
    expect(listCtx.body?.error?.data?.code).toBe('MCP_POLICY_LOAD_FAILED');

    const toggleCallCtx = makeCtx({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'ipd_prereview_checklist_toggle',
        arguments: {
          ...node,
          item_key: 'reg_01',
          status: 'pass',
        },
      },
    });
    await handleMcpProtocolRequest(toggleCallCtx as any, db as unknown as Database);
    expect(toggleCallCtx.status).toBe(503);
    expect(toggleCallCtx.body?.error?.data?.code).toBe('MCP_POLICY_LOAD_FAILED');

    // 5. Real query error on findAll (runtimeSettings) also fails closed for both mcp_role_policy and ipd_ai_prereview_policy
    configModel.findOne = origFindOne;
    configModel.findAll = async () => {
      throw new Error('connection reset');
    };
    await expect(loadRuntimeMcpRolePolicy(db as unknown as Database)).rejects.toMatchObject({
      code: 'MCP_POLICY_LOAD_FAILED',
      status: 503,
    });
    await expect(loadRuntimeAiPrereviewPolicy(db as unknown as Database)).rejects.toMatchObject({
      code: 'MCP_POLICY_LOAD_FAILED',
      status: 503,
    });
    await expect(runAiPrereviewAudit(
      db as unknown as Database,
      { project_code: 'P1', stage_code: 'node_3_10' },
      { userId: '20', numericUserId: 20, name: 'PMO评审员', roles: ['rd_pmo'] },
    )).rejects.toThrow('connection reset');

    // 6. Missing-table error (42P01) on ipd_ai_prereview_policy falls back to default policy
    configModel.findAll = async () => {
      const err = new Error('relation "rd_admin_configs" does not exist') as Error & { code?: string };
      err.code = '42P01';
      throw err;
    };
    expect(await loadRuntimeAiPrereviewPolicy(db as unknown as Database)).toEqual(
      defaultPolicies().ipd_ai_prereview_policy,
    );

    // 7. Query error when reading ipd_ai_prereview_policy inside ipd_prereview_checklist_toggle fails closed without auto-checking
    configModel.findAll = origFindAll;
    await call('ipd_review_findings_submit', {
      ...node,
      run_id: 'run-admin-seed',
      verdict_suggestion: 'ready',
      summary_markdown: '预审通过',
      findings: [],
    }, ['admin']);
    let findAllCalls = 0;
    configModel.findAll = async (...args: any[]) => {
      findAllCalls += 1;
      // 1st call: loadRuntimeMcpRolePolicy succeeds for admin; 2nd call: loadRuntimeAiPrereviewPolicy fails
      if (findAllCalls >= 2) throw new Error('connection reset');
      return origFindAll(...args);
    };
    await expect(call('ipd_prereview_checklist_toggle', {
      ...node,
      run_id: 'run-admin-seed',
      item_key: 'reg_01',
      status: 'pass',
    }, ['admin'])).rejects.toMatchObject({
      code: 'MCP_POLICY_LOAD_FAILED',
      status: 503,
    });
    const reg01AfterPrereviewErr = await model('rd_prereview_checklists').findOne({
      where: { project_work_item_id: 'P1', node_key: 'node_3_10', item_key: 'reg_01' },
    });
    expect(reg01AfterPrereviewErr.is_checked).toBe(false);
    expect(reg01AfterPrereviewErr.verdict).toBe('pending');
    configModel.findAll = origFindAll;
  });

  it('applies dynamic maxRegularFailBeforeBlock from rd_admin_configs and template override in prereview-auditor', async () => {
    const { db, model, setConfig } = await setup();
    await model('rd_prereview_checklists').update(
      { verdict: 'fail', is_checked: false },
      { where: { project_work_item_id: 'P1', node_key: 'node_3_10', item_key: 'reg_01' } },
    );
    await model('rd_prereview_checklists').update(
      { verdict: 'pass', is_checked: true },
      { where: { project_work_item_id: 'P1', node_key: 'node_3_10', item_key: 'reg_02' } },
    );
    await model('rd_prereview_checklists').update(
      { verdict: 'pass', is_checked: true },
      { where: { project_work_item_id: 'P1', node_key: 'node_3_10', item_key: 'veto_01' } },
    );
    const pmoActor = { userId: '20', numericUserId: 20, name: 'PMO评审员', roles: ['rd_pmo'] };

    // Default threshold 3 -> 1 regular fail yields conditional_pass
    const defaultRun = await runAiPrereviewAudit(
      db as unknown as Database,
      { project_code: 'P1', stage_code: 'node_3_10' },
      pmoActor,
    );
    expect(defaultRun.run.overall_verdict).toBe('conditional_pass');

    // Lower threshold in rd_admin_configs to 1 -> same 1 regular fail immediately blocks as failed
    await setConfig('ipd_ai_prereview_policy', {
      ...defaultPolicies().ipd_ai_prereview_policy,
      maxRegularFailBeforeBlock: 1,
    });
    const strictRun = await runAiPrereviewAudit(
      db as unknown as Database,
      { project_code: 'P1', stage_code: 'node_3_10' },
      pmoActor,
    );
    expect(strictRun.run.overall_verdict).toBe('failed');
    expect(strictRun.dimensions[0]?.summary).toContain('阈值 1 项');

    // Template-level maxRegularFailBeforeBlock=2 overrides policy=1 -> back to conditional_pass
    await model('rd_ipd_templates').create({
      template_key: 'tpl_custom_thr',
      name: '自定义阈值模板',
      category: 'PDP',
      version: '2.0',
      is_active: true,
      phases_json: [],
      lanes_json: [],
      nodes_schema_json: [],
      deliverables_schema_json: [],
      criteria_schema_json: [],
      guardrails_json: { guardrails: [], maxRegularFailBeforeBlock: 2, lockVersion: 1 },
    });
    await model('rd_projects').update(
      { template_key: 'tpl_custom_thr' },
      { where: { work_item_id: 'P1' } },
    );
    const tplOverrideRun = await runAiPrereviewAudit(
      db as unknown as Database,
      { project_code: 'P1', stage_code: 'node_3_10' },
      pmoActor,
    );
    expect(tplOverrideRun.run.overall_verdict).toBe('conditional_pass');
    expect(tplOverrideRun.dimensions[0]?.summary).toContain('阈值 2 项');
  });

  it('prefers database template deliverables over BUILTIN_IPD_TEMPLATES in node-deliverables', () => {
    const builtin = BUILTIN_IPD_TEMPLATES[0]!;
    const sampleNode = builtin.nodes.find(n => n.nodeType === 'activity' && Array.isArray(n.deliverables) && n.deliverables.length > 0)!;
    const dbTemplate: IpdTemplate = {
      ...builtin,
      nodes: builtin.nodes.map(n => (
        n.nodeKey === sampleNode.nodeKey
          ? { ...n, deliverables: ['库模板定制交付件A', '库模板定制交付件B'] }
          : n
      )),
    };

    const resolvedFromDb = resolveNodeDeliverables(
      builtin.templateKey,
      { project_work_item_id: 'P1', node_key: sampleNode.nodeKey, node_type: 'activity', raw_json: {} },
      [],
      dbTemplate,
    );
    expect(resolvedFromDb.deliverables.map(d => d.deliverableName)).toEqual(['库模板定制交付件A', '库模板定制交付件B']);

    const resolvedFallback = resolveNodeDeliverables(
      builtin.templateKey,
      { project_work_item_id: 'P1', node_key: sampleNode.nodeKey, node_type: 'activity', raw_json: {} },
      [],
    );
    expect(resolvedFallback.deliverables.map(d => d.deliverableName)).toEqual(sampleNode.deliverables);

    const dbStageTemplate: IpdTemplate = {
      ...builtin,
      nodes: [{ ...sampleNode, nodeKey: 'custom_node', code: 'C1', name: '自定义节点', preReviewStage: '需求', deliverables: undefined }],
      deliverables: [{ key: 'd1', name: '库模板阶段交付件', stage: '需求', isRequired: true, suggestedArtifactKind: 'document', sortOrder: 1 }],
    };
    expect(templateDeliverables(dbStageTemplate, dbStageTemplate.nodes[0]!)).toEqual(['库模板阶段交付件']);
  });
});
