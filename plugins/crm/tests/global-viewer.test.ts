import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { DEFAULT_POOL_POLICY } from '../src/shared/pool-domain';
import { CRM_ROLES, isReadOnlyCrmRole, READONLY_CRM_ROLES, ROLE_LABELS } from '../src/shared/roles';
import { accessAction } from '../src/server/actions';
import { CRM_BLUEPRINT_SPEC } from '../src/server/blueprint';
import { CRM_MCP_READ_ACTIONS, createCrmMcpProvider } from '../src/server/mcp/register-crm-mcp';
import { createPartnerService } from '../src/server/workpartner-service';
import { dealFixture, httpContext, policyRules, type DealFixture } from './deal-fixture';
import { handle, mail, mobile, poolFixture, poolRules, toolActor, type PoolFixture } from './pool-fixture';
import { partnerFixture, type PartnerFixture } from './workpartner-fixture';

const denied = { status: 403 };
const altMobile = ['139', '0013', '9002'].join('');
const altMail = ['viewer', 'example.test'].join('@');

function addGlobalViewer(f: Pick<DealFixture, 'state'>, id = 12, lines: string[] = ['alpha']) {
  f.state.tables.users.push({ id });
  f.state.tables.rolesUsers.push({ userId: id, roleName: 'crm_global_viewer' });
  f.state.tables.crm_user_scope_ext.push({
    user_id: id, region: 'west', org_path: 'west/field', team_id: 'W', product_lines: lines, enabled: true,
  });
  return id;
}

function rulesWithGlobalViewer(
  base: { domain: string; action: string; allowedRoles: string[] }[],
  includeWrites = false,
) {
  return base.map(rule => ({
    ...rule,
    allowedRoles: includeWrites || /[._]read$/.test(rule.action)
      ? [...new Set([...rule.allowedRoles, 'crm_global_viewer'])]
      : rule.allowedRoles,
  }));
}

describe('crm_global_viewer role (global read-only + zero plaintext PII + strict 403 writes)', () => {
  let df: DealFixture;
  let pf: PoolFixture;
  let wp: PartnerFixture;

  beforeAll(async () => {
    df = await dealFixture();
    pf = await poolFixture();
    wp = await partnerFixture();
  }, 60_000);

  beforeEach(async () => {
    await df.reset();
    await pf.start();
    await wp.start();
  });

  it('registers role metadata, helper predicates, blueprint permission matrix and readOnly access response', async () => {
    expect(CRM_ROLES).toContain('crm_global_viewer');
    expect(ROLE_LABELS.crm_global_viewer).toBe('销售全量只读');
    expect(READONLY_CRM_ROLES).toEqual(['crm_viewer', 'crm_global_viewer']);
    expect(isReadOnlyCrmRole('crm_global_viewer')).toBe(true);
    expect(isReadOnlyCrmRole('crm_viewer')).toBe(true);
    expect(isReadOnlyCrmRole('crm_mgmt')).toBe(false);
    expect(isReadOnlyCrmRole(null)).toBe(false);
    expect(['crm_global_viewer', 'crm_viewer'].every(isReadOnlyCrmRole)).toBe(true);

    const row = CRM_BLUEPRINT_SPEC.architecture?.permissionMatrix?.rows?.find(
      item => item.role === ROLE_LABELS.crm_global_viewer,
    );
    expect(row).toMatchObject({
      role: '销售全量只读',
      read: '授权产品线只读',
      write: '禁止',
      approve: '禁止',
    });

    const viewerId = addGlobalViewer(df, 12, ['alpha']);
    const ctx = httpContext('GET', viewerId, 'crm_global_viewer');
    await accessAction(df.read)(ctx, vi.fn());
    expect(ctx.body).toEqual({
      roles: ['crm_global_viewer'],
      productLines: ['alpha'],
      readOnly: true,
    });
  });

  it('grants cross-region/team/owner read visibility within productLines while masking non-owner PII and blocking all writes (leads, accounts, deals, blockers)', async () => {
    const viewerId = addGlobalViewer(df, 12, ['alpha']);
    // Grant even write actions in rbac_policies to verify requireWritable & isReadOnlyCrmRole enforce 403 unconditionally.
    await df.configure('platform', 'rbac_policies', { rules: rulesWithGlobalViewer(policyRules(), true) });
    const viewer = await df.actor(viewerId);

    // Seed leads across east (owner 4, alpha), west (owner 8, alpha), and east (owner 5, beta).
    const eastLead = await df.lead(4, { phone: mobile, contactName: '华东线索联系人' });
    const westLead = await df.lead(8, { phone: altMobile, contactName: '华西线索联系人' });
    const betaLead = await df.lead(5, { productLine: 'beta', company: '二线产线公司' });
    await df.pg.query('UPDATE crm_leads SET contact_email = $1, contact_im = $2 WHERE id = $3', [mail, handle, eastLead.id]);

    // Seed accounts & contacts across east (owner 4, alpha), west (owner 8, alpha), and east (owner 5, beta).
    const eastAccount = await df.account(4, { name: '华东测试客户' });
    const westAccount = await df.account(8, { name: '华西测试客户' });
    const betaAccount = await df.account(5, { name: '二线测试客户', productLine: 'beta' });
    const { contact } = await df.accounts.createContact(await df.actor(4), {
      accountId: eastAccount.id, name: '华东对接人', phone: mobile, email: mail, imHandle: handle,
    });

    // Seed deals & blocker across east/west (alpha) and beta.
    const eastDeal = await df.deal(4, { accountId: eastAccount.id, name: '华东商机' });
    const westDeal = await df.deal(8, { accountId: westAccount.id, name: '华西商机' });
    const betaDeal = await df.deal(5, { accountId: betaAccount.id, name: '二线商机', productLine: 'beta' });
    const { blocker } = await df.actions.createBlocker(await df.actor(4), {
      dealId: eastDeal.id, title: '工程评审', targetDepartment: 'rd', assigneeId: '20', dueDate: '2026-12-25',
    });

    // Positive: Lead reads across regions in alpha, excluded beta, zero plaintext PII.
    const leadMeta = await df.leads.metadata(viewer);
    expect(leadMeta.views).toEqual(['personal', 'management']);
    const leadList = await df.leads.leadList(viewer, { view: 'management' });
    expect(leadList.items.map(item => item.id).sort()).toEqual([eastLead.id, westLead.id].sort());
    expect(JSON.stringify(leadList)).not.toContain(mobile);
    expect(JSON.stringify(leadList)).not.toContain(altMobile);
    expect(JSON.stringify(leadList)).not.toContain(mail);

    const leadDetail = await df.leads.leadGet(viewer, { leadId: eastLead.id });
    expect(leadDetail.lead.id).toBe(eastLead.id);
    expect(leadDetail.lead.phone).not.toBe(mobile);
    expect(leadDetail.lead.email).not.toBe(mail);
    expect(leadDetail.lead.wechat).not.toBe(handle);
    await expect(df.leads.leadGet(viewer, { leadId: betaLead.id })).rejects.toMatchObject(denied);
    await expect(df.leads.leadAnalytics(viewer, { view: 'management' })).resolves.toMatchObject({ total: 2 });
    await expect(df.leads.stageBoard(viewer, { view: 'management' })).resolves.toMatchObject({ view: 'management' });

    // Positive: Account & contact reads across regions in alpha, excluded beta, zero plaintext PII.
    const accountList = await df.accounts.listAccounts(viewer, { view: 'management' });
    expect(accountList.items.map(item => item.id).sort()).toEqual([eastAccount.id, westAccount.id].sort());
    await expect(df.accounts.getAccount(viewer, { accountId: eastAccount.id })).resolves.toMatchObject({ account: { id: eastAccount.id } });
    await expect(df.accounts.getAccount(viewer, { accountId: betaAccount.id })).rejects.toMatchObject(denied);
    const contacts = await df.accounts.listContacts(viewer, { accountId: eastAccount.id });
    expect(contacts.total).toBe(1);
    expect(JSON.stringify(contacts)).not.toContain(mobile);
    expect(JSON.stringify(contacts)).not.toContain(mail);
    expect(JSON.stringify(contacts)).not.toContain(handle);

    // Positive: Deal, blocker & timeline reads across regions in alpha, excluded beta; metadata exposes read actions only.
    const dealMeta = await df.actions.dealMetadata(viewer, {});
    expect(dealMeta.actions).toEqual(['deal.read', 'deal.mcp_read']);
    const dealList = await df.actions.listDeals(viewer, { view: 'management' });
    expect(dealList.items.map(item => item.id).sort()).toEqual([eastDeal.id, westDeal.id].sort());
    const dealDetail = await df.actions.getDeal(viewer, { dealId: eastDeal.id });
    expect(dealDetail.deal.id).toBe(eastDeal.id);
    expect(dealDetail.blockers).toHaveLength(1);
    await expect(df.actions.getDeal(viewer, { dealId: betaDeal.id })).rejects.toMatchObject(denied);
    await expect(df.actions.dealBoard(viewer, { view: 'management' })).resolves.toMatchObject({ view: 'management' });
    await expect(df.actions.timeline(viewer, { dealId: eastDeal.id })).resolves.toBeDefined();

    // Negative: All lead write actions must return 403.
    await expect(df.leads.createLead(viewer, { eventKey: df.key(), productLine: 'alpha', company: '禁建公司' })).rejects.toMatchObject(denied);
    await expect(df.leads.updateLead(viewer, { leadId: eastLead.id, eventKey: df.key(), version: eastLead.version, requirementSummary: '禁改' })).rejects.toMatchObject(denied);
    await expect(df.leads.scoreLead(viewer, { leadId: eastLead.id, eventKey: df.key() })).rejects.toMatchObject(denied);
    await expect(df.leads.routeLead(viewer, { leadId: eastLead.id, eventKey: df.key(), version: eastLead.version })).rejects.toMatchObject(denied);
    await expect(df.leads.marketConfirm(viewer, { leadId: eastLead.id, eventKey: df.key(), version: eastLead.version })).rejects.toMatchObject(denied);
    await expect(df.leads.leaderReassign(viewer, { leadId: eastLead.id, eventKey: df.key(), version: eastLead.version, ownerId: '4', reason: '禁改派' })).rejects.toMatchObject(denied);
    await expect(df.leads.advanceStage(viewer, { leadId: eastLead.id, eventKey: df.key(), version: eastLead.version, toStatus: 'qualified' })).rejects.toMatchObject(denied);
    await expect(df.leads.softDeleteLead(viewer, { leadId: eastLead.id, eventKey: df.key(), version: eastLead.version, reason: '禁删' })).rejects.toMatchObject(denied);
    await expect(df.leads.convertToDeal(viewer, { leadId: eastLead.id, eventKey: df.key(), version: eastLead.version })).rejects.toMatchObject(denied);

    // Negative: All account & contact write actions must return 403.
    await expect(df.accounts.createAccount(viewer, { name: '禁建客户', productLine: 'alpha' })).rejects.toMatchObject(denied);
    await expect(df.accounts.updateAccount(viewer, { accountId: eastAccount.id, version: eastAccount.version, name: '禁改客户' })).rejects.toMatchObject(denied);
    await expect(df.accounts.createContact(viewer, { accountId: eastAccount.id, name: '禁建联系人', phone: altMobile, email: altMail })).rejects.toMatchObject(denied);
    await expect(df.accounts.updateContact(viewer, { contactId: contact.id, version: contact.version, name: '禁改联系人' })).rejects.toMatchObject(denied);
    await expect(df.accounts.revealContact(viewer, { contactId: contact.id })).rejects.toMatchObject(denied);
    await expect(df.accounts.batchTransferAccounts(viewer, { items: [{ accountId: eastAccount.id, version: eastAccount.version }], ownerId: '8', reason: '禁转交' })).rejects.toMatchObject(denied);
    await expect(df.accounts.exportAccounts(viewer, {})).rejects.toMatchObject(denied);

    // Negative: All deal & blocker write actions (including starDeal & resolveBlocker) must return 403.
    await expect(df.actions.createDeal(viewer, { eventKey: df.key(), accountId: eastAccount.id, name: '禁建商机' })).rejects.toMatchObject(denied);
    await expect(df.actions.updateDeal(viewer, { dealId: eastDeal.id, version: eastDeal.version, name: '禁改商机' })).rejects.toMatchObject(denied);
    await expect(df.actions.starDeal(viewer, { dealId: eastDeal.id, starred: true })).rejects.toMatchObject(denied);
    await expect(df.actions.advanceDeal(viewer, { dealId: eastDeal.id, version: eastDeal.version, toStage: 'solution' })).rejects.toMatchObject(denied);
    await expect(df.actions.reopenDeal(viewer, { dealId: eastDeal.id, version: eastDeal.version, toStage: 'negotiation', reason: '禁重开' })).rejects.toMatchObject(denied);
    await expect(df.actions.addTimelineNote(viewer, { dealId: eastDeal.id, eventKey: df.key(), note: '禁写备注' })).rejects.toMatchObject(denied);
    await expect(df.actions.createBlocker(viewer, { dealId: eastDeal.id, title: '禁建卡点', targetDepartment: 'rd', assigneeId: '20', dueDate: '2026-12-25' })).rejects.toMatchObject(denied);
    await expect(df.actions.nudgeBlocker(viewer, { blockerId: blocker.id })).rejects.toMatchObject(denied);
    await expect(df.actions.resolveBlocker(
      { id: String(viewerId), roles: ['crm_global_viewer'], impersonating: false },
      { blockerId: blocker.id, version: blocker.version, resolution: '禁解决' },
    )).rejects.toMatchObject(denied);
    // Empty roles must not falsely trigger isReadOnlyCrmRole [].every(); still fails with CRM_ACTION_DENIED.
    await expect(df.actions.resolveBlocker(
      { id: '20', roles: [], impersonating: false },
      { blockerId: blocker.id, version: blocker.version, resolution: '空角色' },
    )).rejects.toMatchObject({ status: 403, code: 'CRM_ACTION_DENIED' });
  });

  it('supports cross-region domestic pool reads with zero PII and blocks all pool & workpartner writes', async () => {
    const viewerId = addGlobalViewer(pf, 12, ['alpha']);
    await pf.configure('platform', 'rbac_policies', { rules: rulesWithGlobalViewer(poolRules(), true) });
    const viewer = await pf.actor(viewerId);

    const eastPooled = await pf.pooled(4, { name: '华东公海客户' });
    const westPooled = await pf.pooled(8, { name: '华西公海客户' });
    const activeAccount = await pf.account(4, { name: '在跟客户' });

    const meta = await pf.pool.poolMetadata(viewer, {});
    expect(meta.actions).toEqual(['pool.read', 'pool.insights_read', 'pool.audit_read', 'pool.mcp_read']);
    const listed = await pf.pool.listPool(viewer, {});
    expect(listed.items.map(item => item.accountId).sort()).toEqual([eastPooled.accountId, westPooled.accountId].sort());
    expect(JSON.stringify(listed)).not.toContain(mobile);
    expect(JSON.stringify(listed)).not.toContain(mail);

    const detail = await pf.pool.getPoolAccount(viewer, { accountId: eastPooled.accountId });
    expect(detail.item.accountId).toBe(eastPooled.accountId);
    expect(JSON.stringify(detail)).not.toContain(mobile);
    expect(JSON.stringify(detail)).not.toContain(mail);
    await expect(pf.pool.poolReminders(viewer, {})).resolves.toBeDefined();
    await expect(pf.pool.poolInsights(viewer, {})).resolves.toBeDefined();

    // All pool writes must return 403 even if rbac_policies includes crm_global_viewer.
    await expect(pf.pool.claimPoolAccount(viewer, { accountId: eastPooled.accountId, version: eastPooled.version })).rejects.toMatchObject(denied);
    await expect(pf.pool.returnToPool(viewer, { accountId: activeAccount.id, version: activeAccount.version, reason: 'no_demand' })).rejects.toMatchObject(denied);
    await expect(pf.pool.assignPoolAccount(viewer, { accountId: eastPooled.accountId, version: eastPooled.version, ownerId: '4' })).rejects.toMatchObject(denied);
    await expect(pf.pool.forcePoolEntry(viewer, { accountId: activeAccount.id, version: activeAccount.version, reason: 'owner_left' })).rejects.toMatchObject(denied);
    await expect(pf.pool.updatePoolPolicy(viewer, { expectedVersion: 1, ...DEFAULT_POOL_POLICY })).rejects.toMatchObject(denied);

    // WorkPartner write tool must return 403.
    const wpViewerId = addGlobalViewer(wp, 12, ['alpha']);
    await wp.configure('platform', 'rbac_policies', { rules: rulesWithGlobalViewer(policyRules(), true) });
    await expect(wp.service.prepare(wp.as(wpViewerId), { text: '今天拜访了客户并沟通了需求' })).rejects.toMatchObject(denied);
  });

  it('enforces fail-closed MCP readonly policies and cross-region read visibility without PII leakage', async () => {
    const viewerId = addGlobalViewer(pf, 12, ['alpha']);
    const eastLead = await pf.lead(4, { phone: mobile, company: '华东线索公司' });
    const eastAccount = await pf.account(4, { name: '华东台账客户' });
    await pf.accounts.createContact(await pf.actor(4), {
      accountId: eastAccount.id, name: '联系人甲', phone: mobile, email: mail, imHandle: handle,
    });
    const eastDeal = await pf.deal(4, { accountId: eastAccount.id, name: '华东合作商机' });

    const partner = createPartnerService(pf.db, pf.read, { now: () => pf.state.clock });
    const registry = createMcpRegistry();
    const unregister = registry.register(createCrmMcpProvider({
      db: pf.db, read: pf.read, now: () => pf.state.clock, partner,
    }));
    const call = async (name: string, args: Record<string, unknown>, actor: McpToolActor) => {
      const res = registry.resolveTool(name, actor);
      if (res.status !== 'ok') throw Object.assign(new Error(res.status), denied);
      return res.tool.execute(args, { actor, signal: new AbortController().signal }) as Promise<Record<string, unknown>>;
    };
    const mcpViewer = toolActor(viewerId, ['crm_global_viewer']);

    try {
      // Fail-closed: before crm_global_viewer is granted in rbac_policies, readonly MCP tools deny with 403.
      await expect(call('crm_search_leads', {}, mcpViewer)).rejects.toMatchObject(denied);

      // Grant readonly MCP actions in rbac_policies.
      const existing = new Map(rulesWithGlobalViewer(poolRules(), false).map(r => [r.action, r]));
      for (const action of CRM_MCP_READ_ACTIONS) {
        const prev = existing.get(action);
        existing.set(action, {
          domain: 'crm', action,
          allowedRoles: [...new Set([...(prev?.allowedRoles ?? ['crm_admin']), 'crm_global_viewer'])],
        });
      }
      await pf.configure('platform', 'rbac_policies', { rules: [...existing.values()] });

      const leadsRes = await call('crm_search_leads', {}, mcpViewer);
      expect(JSON.stringify(leadsRes)).toContain(eastLead.id);
      expect(JSON.stringify(leadsRes)).not.toContain(mobile);

      const accountsRes = await call('crm_search_accounts', {}, mcpViewer);
      expect(JSON.stringify(accountsRes)).toContain(eastAccount.id);
      expect(JSON.stringify(accountsRes)).not.toContain(mobile);
      expect(JSON.stringify(accountsRes)).not.toContain(mail);

      const dealsRes = await call('crm_list_deals', {}, mcpViewer);
      expect(JSON.stringify(dealsRes)).toContain(eastDeal.id);

      const digestRes = await call('crm_sales_digest', {}, mcpViewer);
      expect(digestRes).toBeDefined();
      expect(JSON.stringify(digestRes)).not.toContain(mobile);
    } finally {
      unregister();
    }
  });

  it('keeps non-owner PII masked and blocks writes to other owners when crm_sales is combined with crm_global_viewer', async () => {
    // User 4 is a regular east/alpha crm_sales; grant crm_global_viewer on top of crm_sales.
    df.state.tables.rolesUsers.push({ userId: 4, roleName: 'crm_global_viewer' });
    await df.configure('platform', 'rbac_policies', { rules: rulesWithGlobalViewer(policyRules(), true) });
    const composite = await df.actor(4);
    expect(composite.roles).toEqual(['crm_sales', 'crm_global_viewer']);

    // Own lead (owner 4) vs other owner's alpha lead (owner 8).
    const ownLead = await df.lead(4, { phone: mobile, contactName: '本人线索联系人' });
    const otherLead = await df.lead(8, { phone: altMobile, contactName: '他人线索联系人' });
    await df.pg.query('UPDATE crm_leads SET contact_email = $1, contact_im = $2 WHERE id = $3', [altMail, handle, otherLead.id]);

    // Other owner's alpha account, contact & deal.
    const otherAccount = await df.account(8, { name: '他人alpha客户' });
    const { contact: otherContact } = await df.accounts.createContact(await df.actor(8), {
      accountId: otherAccount.id, name: '他人对接人', phone: altMobile, email: altMail, imHandle: handle,
    });
    const otherDeal = await df.deal(8, { accountId: otherAccount.id, name: '他人alpha商机' });

    // Read: composite actor can view other owner's alpha lead in management view & detail, but PII stays masked.
    const listRes = await df.leads.leadList(composite, { view: 'management' });
    expect(listRes.items.map(item => item.id).sort()).toEqual([ownLead.id, otherLead.id].sort());
    const otherDetail = await df.leads.leadGet(composite, { leadId: otherLead.id });
    expect(otherDetail.lead.id).toBe(otherLead.id);
    expect(otherDetail.lead.phone).not.toBe(altMobile);
    expect(otherDetail.lead.email).not.toBe(altMail);
    expect(otherDetail.lead.wechat).not.toBe(handle);
    expect(JSON.stringify(otherDetail)).not.toContain(altMobile);
    expect(JSON.stringify(otherDetail)).not.toContain(altMail);
    expect(JSON.stringify(otherDetail)).not.toContain(handle);

    // Read: own lead still returns plaintext contact info as normal crm_sales.
    const ownDetail = await df.leads.leadGet(composite, { leadId: ownLead.id });
    expect(ownDetail.lead.phone).toBe(mobile);

    // Write denial: crm_global_viewer must NOT widen write scope on other owner's lead, account, contact, or deal.
    await expect(df.leads.updateLead(composite, {
      leadId: otherLead.id, eventKey: df.key(), version: otherLead.version, requirementSummary: '越权修改',
    })).rejects.toMatchObject(denied);
    await expect(df.leads.scoreLead(composite, { leadId: otherLead.id, eventKey: df.key() })).rejects.toMatchObject(denied);
    await expect(df.leads.advanceStage(composite, {
      leadId: otherLead.id, eventKey: df.key(), version: otherLead.version, toStatus: 'qualified',
    })).rejects.toMatchObject(denied);
    await expect(df.leads.createLead(composite, {
      eventKey: df.key(), productLine: 'alpha', company: '越权指定他人公司', ownerId: '8',
    })).rejects.toMatchObject(denied);

    // Callback merge on other owner's lead must NOT mutate the lead or return plaintext PII.
    const cbRes = await df.leads.callbackMerge(composite, {
      eventKey: df.key(), productLine: 'alpha', phone: altMobile, requirementSummary: '回呼试探',
    });
    expect(cbRes.merged).toBe(false);
    expect(cbRes.reviewRequired).toBe(true);
    expect(JSON.stringify(cbRes)).not.toContain(altMobile);
    expect(JSON.stringify(cbRes)).not.toContain(altMail);
    expect(JSON.stringify(cbRes)).not.toContain(handle);

    await expect(df.accounts.updateAccount(composite, {
      accountId: otherAccount.id, version: otherAccount.version, name: '越权改客户',
    })).rejects.toMatchObject(denied);
    await expect(df.accounts.updateContact(composite, {
      contactId: otherContact.id, version: otherContact.version, name: '越权改联系人',
    })).rejects.toMatchObject(denied);
    await expect(df.accounts.revealContact(composite, { contactId: otherContact.id })).rejects.toMatchObject(denied);
    await expect(df.actions.updateDeal(composite, {
      dealId: otherDeal.id, version: otherDeal.version, name: '越权改商机',
    })).rejects.toMatchObject(denied);
    await expect(df.actions.advanceDeal(composite, {
      dealId: otherDeal.id, version: otherDeal.version, toStage: 'solution',
    })).rejects.toMatchObject(denied);
    await expect(df.actions.createBlocker(composite, {
      dealId: otherDeal.id, title: '越权卡点', targetDepartment: 'rd', assigneeId: '20', dueDate: '2026-12-25',
    })).rejects.toMatchObject(denied);
  });
});
