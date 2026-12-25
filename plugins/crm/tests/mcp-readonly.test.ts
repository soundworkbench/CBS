import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMcpRegistry, type McpToolActor } from '../../workbench-shell/src/shared/server-registry';
import { CRM_BLUEPRINT_SPEC } from '../src/server/blueprint';
import {
  CRM_MCP_READ_ACTIONS, CRM_MCP_READ_TOOL_NAMES, createCrmMcpProvider, discoverCrmMcpTools, registerCrmMcp,
} from '../src/server/mcp/register-crm-mcp';
import { createPartnerService } from '../src/server/workpartner-service';
import { mail, mobile, poolFixture, poolRules, toolActor, type PoolFixture } from './pool-fixture';

const EVERYBODY = ['crm_admin', 'crm_mgmt', 'crm_team_lead', 'crm_dept_head', 'crm_sales', 'crm_marketing', 'crm_viewer'];
const altMobile = ['139', '0013', '9001'].join('');
const altMail = ['contact', 'example.org'].join('@');

function fullPolicyRules() {
  const existing = new Map<string, { domain: string; action: string; allowedRoles: string[] }>(
    poolRules().map(r => [r.action, r]),
  );
  for (const action of CRM_MCP_READ_ACTIONS) {
    if (!existing.has(action)) {
      existing.set(action, { domain: 'crm', action, allowedRoles: EVERYBODY });
    }
  }
  return [...existing.values()];
}

describe('CRM Phase 1 Batch 2 Card 5A — 7 readonly MCP tools', () => {
  let f: PoolFixture;

  beforeAll(async () => {
    f = await poolFixture();
  });

  beforeEach(async () => {
    await f.start();
    await f.configure('platform', 'rbac_policies', { rules: fullPolicyRules() });
    await f.configure('platform', 'work_calendar', { utcOffsetMinutes: 480, holidays: [], workdays: [] });
  });

  function makeCaller(timeoutMs?: number) {
    const partner = createPartnerService(f.db, f.read, { now: () => f.state.clock });
    const app = { resourceManager: {} };
    const remove = registerCrmMcp(app, { db: f.db, read: f.read, now: () => f.state.clock, timeoutMs, partner });
    const registry = createMcpRegistry();
    const provider = createCrmMcpProvider({ db: f.db, read: f.read, now: () => f.state.clock, timeoutMs, partner });
    const unregister = registry.register(provider);
    const call = async (
      name: string,
      args: Record<string, unknown>,
      actor: McpToolActor = toolActor(4, ['crm_sales']),
      signal?: AbortSignal,
    ) => {
      const res = registry.resolveTool(name, actor);
      if (res.status !== 'ok') throw Object.assign(new Error(res.status), { status: 403, code: 'CRM_ACCESS_DENIED' });
      return res.tool.execute(args, { actor, signal: signal ?? new AbortController().signal }) as Promise<Record<string, unknown>>;
    };
    return { app, registry, provider, call, cleanup: () => { remove(); unregister(); } };
  }

  it('registers strictly 7 readonly + 3 partner tools via register-crm-mcp with no legacy aliases and synced blueprint', () => {
    const { registry, cleanup } = makeCaller();
    const actor = toolActor(1, ['crm_admin']);
    const listed = registry.listToolsForActor(actor);
    const readTools = listed.filter(t => t.tier === 'read').map(t => t.name);
    const writeTools = listed.filter(t => t.tier === 'controlled_write').map(t => t.name);

    expect(listed).toHaveLength(10);
    expect(readTools).toEqual([...CRM_MCP_READ_TOOL_NAMES, 'crm_resolve_context']);
    expect(writeTools).toEqual(['crm_prepare_followup_draft', 'crm_commit_or_undo_followup']);

    for (const legacy of ['crm_deals_search', 'crm_deals_get', 'crm_pool_search', 'crm_pool_get', 'crm_my_access']) {
      expect(registry.resolveTool(legacy, actor).status).toBe('not_found');
    }

    const leaves = CRM_BLUEPRINT_SPEC.nodes.flatMap(d => d.children!.flatMap(m => m.children!.flatMap(s => s.children!)));
    const mountLeaf = leaves.find(l => l.id === 'crm.copilot-mcp.mcp-registry-mount')!;
    const readLeaf = leaves.find(l => l.id === 'crm.copilot-mcp.mcp-readonly-tools')!;
    expect(mountLeaf.coveredPaths).toContain('plugins/crm/src/server/mcp/register-crm-mcp.ts');
    expect(readLeaf.coveredPaths).toContain('plugins/crm/src/server/mcp/readonly-tools.ts');
    for (const toolName of CRM_MCP_READ_TOOL_NAMES) {
      expect(readLeaf.entryCoverage?.mcp).toContain(toolName);
    }

    cleanup();
    expect(registry.countTools()).toBe(0);
  });

  it('enforces 401 anonymous, 403 disabled/mcp_read_enabled, fail-closed config, discovery filter and dual-role isolation', async () => {
    const { provider, call, cleanup } = makeCaller();
    const leadTool = provider.tools.find(t => t.name === 'crm_search_leads')!;

    // 401 anonymous
    const anonActor = { userId: '', numericUserId: null, displayName: '', roles: [], keyId: 'anon', keyPrefix: 'anon', keyName: 'anon' };
    await expect(leadTool.execute({}, { actor: anonActor, signal: new AbortController().signal }))
      .rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });

    // 403 disabled user
    const user4 = f.state.tables.users.find(u => Number(u.id) === 4)!;
    user4.status = 'disabled';
    await expect(call('crm_search_leads', {}, toolActor(4, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'USER_DISABLED' });
    delete user4.status;

    // 403 mcp_read_enabled = false
    const scope4 = f.state.tables.crm_user_scope_ext.find(s => Number(s.user_id) === 4)!;
    scope4.mcp_read_enabled = false;
    await expect(call('crm_search_leads', {}, toolActor(4, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'MCP_READ_DISABLED' });
    delete scope4.mcp_read_enabled;

    // Discovery filters by live canPerformPolicyAction
    await f.configure('platform', 'rbac_policies', {
      rules: [
        { domain: 'crm', action: 'mcp.leads_read', allowedRoles: ['crm_sales'] },
        { domain: 'crm', action: 'lead.read', allowedRoles: ['crm_sales'] },
      ],
    });
    const discovered = await discoverCrmMcpTools({ db: f.db, read: f.read, now: () => f.state.clock }, toolActor(4, ['crm_sales']));
    expect(discovered.map(t => t.name)).toEqual(['crm_search_leads']);

    // Dual-role evaluation: user 1 holds both crm_admin and crm_sales, but only crm_sales has mcp.leads_read + lead.read
    f.state.tables.rolesUsers.push({ userId: 1, roleName: 'crm_sales', default: false });
    await f.leads.createLead(await f.actor(4), {
      eventKey: f.key(), company: '他人线索公司', source: 'official_site', region: 'east', productLine: 'alpha',
      phone: altMobile, contactName: '李四',
    });
    const dualRes = await call('crm_search_leads', {}, toolActor(1, ['crm_admin', 'crm_sales']));
    expect((dualRes.items as unknown[]).length).toBe(0);

    // Fail-closed when rbac_policies missing
    await f.pg.exec("DELETE FROM wb_platform_configs WHERE namespace = 'platform' AND module = 'rbac_policies'");
    await expect(call('crm_search_leads', {}, toolActor(4, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'POLICY_UNAVAILABLE' });

    // Audit records exist for 401 and 403 with hitCount = 0
    const audits = await f.rows("SELECT actor_user_id, status, after_json FROM sw_governance_audit_logs WHERE action = 'crm.mcp.read' ORDER BY id");
    expect(audits.some(a => String(a.actor_user_id) === '0' && (a.after_json as Record<string, unknown>).statusCode === 401 &&
      (a.after_json as Record<string, unknown>).hitCount === 0)).toBe(true);
    expect(audits.some(a => (a.after_json as Record<string, unknown>).statusCode === 403 &&
      (a.after_json as Record<string, unknown>).hitCount === 0)).toBe(true);
    cleanup();
  });

  it('crm_search_leads filters 48h overdue using work_calendar, masks phoneLast4, and binds cursor to caller and filters', async () => {
    const { call, cleanup } = makeCaller();
    // Created Monday 2026-12-14 02:00Z, checked Wednesday 2026-12-16 02:00Z -> 48 working hours elapsed
    f.at('2026-12-14T02:00:00.000Z');
    const { lead: l1 } = await f.leads.createLead(await f.actor(4), {
      eventKey: f.key(), company: '超期线索企业', source: 'official_site', region: 'east', productLine: 'alpha',
      phone: mobile, contactName: '张先生', requirementSummary: '私密需求备注',
    });
    if (!l1) throw new Error('expected l1');
    await f.pg.query("UPDATE crm_leads SET status = 'assigned', status_changed_at = $2, contact_email = $3 WHERE id = $1", [
      l1.id, '2026-12-14T02:00:00.000Z', mail,
    ]);

    f.at('2026-12-16T01:00:00.000Z');
    const { lead: l2 } = await f.leads.createLead(await f.actor(4), {
      eventKey: f.key(), company: '新建线索企业', source: 'official_site', region: 'east', productLine: 'alpha',
      phone: altMobile, contactName: '王女士',
    });
    if (!l2) throw new Error('expected l2');
    await f.pg.query("UPDATE crm_leads SET status = 'assigned', status_changed_at = $2, contact_email = $3 WHERE id = $1", [
      l2.id, '2026-12-16T01:00:00.000Z', altMail,
    ]);

    f.at('2026-12-16T02:00:00.000Z');
    const overdueOnly = await call('crm_search_leads', { overdue_48h: true, pending_first_call: true }, toolActor(4, ['crm_sales']));
    const items = overdueOnly.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: l1.id,
      overdue48h: true,
      pendingFirstCall: true,
      todo: '待首通',
      phoneLast4: '****' + mobile.slice(-4),
      path: '/crm/leads/' + l1.id,
    });
    expect(items[0].ownerName).toBe('成员戊');

    // Double-layer redaction even for admin
    const adminRes = await call('crm_search_leads', { limit: 1 }, toolActor(1, ['crm_admin']));
    const serialized = JSON.stringify(adminRes);
    for (const secret of [mobile, altMobile, mail, altMail, '张先生', '王女士', '私密需求备注']) {
      expect(serialized).not.toContain(secret);
    }

    // Cursor binding: works for same user & filters, rejects different user (403) and different filters (400)
    const cursor = adminRes.nextCursor as string;
    expect(cursor).toBeTruthy();
    const page2 = await call('crm_search_leads', { limit: 1, cursor }, toolActor(1, ['crm_admin']));
    expect((page2.items as unknown[]).length).toBe(1);
    await expect(call('crm_search_leads', { limit: 1, cursor }, toolActor(4, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });
    await expect(call('crm_search_leads', { limit: 1, status: 'assigned', cursor }, toolActor(1, ['crm_admin'])))
      .rejects.toMatchObject({ status: 400, code: 'INVALID_CURSOR' });

    // Out-of-scope product line -> 403
    await expect(call('crm_search_leads', { product_line: 'beta' }, toolActor(4, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'PRODUCT_LINE_LOCKED' });
    cleanup();
  });

  it('crm_search_accounts returns group/BG/BU/channel summary without timeline and isolates foreign parent names', async () => {
    const { call, cleanup } = makeCaller();
    const parent = await f.account(4, { name: '星辰控股集团', ownershipType: 'wholly_owned' });
    const child = await f.account(4, {
      name: '星辰华东子公司', ownershipType: 'independent', parentGroupId: parent.id,
      bgName: '工业声学BG', bgRegionFocus: '华东', buName: '传感器BU',
    });
    await f.pg.query('UPDATE crm_accounts SET last_deal_at = $2 WHERE id = $1', [child.id, '2026-10-01T00:00:00.000Z']);
    await f.pg.query("INSERT INTO crm_account_links (account_id, partner_id, kind, created_by, created_at) VALUES ($1, $2, 'distributor', 4, now())", [child.id, parent.id]);

    const res = await call('crm_search_accounts', {
      parent_group_id: parent.id, protection_state: 'protected',
    }, toolActor(4, ['crm_sales']));
    const items = res.items as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: child.id,
      protectionState: 'protected',
      groupSummary: {
        parentGroupId: parent.id,
        parentGroupName: '星辰控股集团',
        bgName: '工业声学BG',
        buName: '传感器BU',
      },
      channelSummary: { partnerKinds: ['distributor'], linkCount: 1 },
      path: '/crm/accounts/' + child.id,
    });
    expect(items[0]).not.toHaveProperty('recentTimeline');
    expect(res.summary).toMatchObject({ total: 1, protectedCount: 1 });
    cleanup();
  });

  it('crm_get_account_snapshot returns 360 summary, deduplicated timeline excluding undone partner followups, and blocks out-of-scope IDs', async () => {
    const { call, cleanup } = makeCaller();
    const acct = await f.account(4, { name: '全景测试客户' });
    await f.accounts.createContact(await f.actor(4), {
      accountId: acct.id, name: '私密联系人', phone: mobile, email: mail,
    });
    const deal = await f.deal(4, { accountId: acct.id, amount: 200_000, requirementSummary: '内部商机备注' });
    await f.pg.query("UPDATE crm_deals SET stage = 'quote', probability = 50 WHERE id = $1", [deal.id]);

    // Add an active note and an undone partner followup
    await f.actions.addTimelineNote(await f.actor(4), {
      accountId: acct.id, eventKey: 'evt-snap-1', note: '这是一条绝不能泄露的私密跟进备注',
    });
    const partner = createPartnerService(f.db, f.read, { now: () => f.state.clock });
    const subject = { userId: '4', roles: ['crm_sales'], clientId: 'mcp' };
    const draft1 = await partner.prepare(subject, { text: '拜访全景测试客户确认报价', entity_key: 'account:' + acct.id });
    if (!('draft_id' in draft1)) throw new Error('expected draft_id');
    const committed1 = await partner.commit(subject, { draft_id: draft1.draft_id, mode: 'followup_only', explicit_confirm: true });
    if (!('followup_id' in committed1)) throw new Error('expected followup_id');
    await partner.undo(subject, { followup_id: committed1.followup_id });

    const snap = await call('crm_get_account_snapshot', { account_id: acct.id, timeline_limit: 5 }, toolActor(4, ['crm_sales']));
    expect(snap.contactCount).toBe(1);
    expect(snap.openDealsSummary).toMatchObject({ count: 1, totalAmount: 200_000, weightedAmount: 100_000 });
    const timeline = snap.recentTimeline as Array<Record<string, unknown>>;
    expect(timeline.length).toBeGreaterThanOrEqual(1);
    // Undone partner followup must be excluded, and every timeline entry only has eventKey/at/type/status
    for (const entry of timeline) {
      expect(Object.keys(entry).sort()).toEqual(['at', 'eventKey', 'status', 'type']);
      expect(entry.status).not.toBe('undone');
    }
    const textOut = JSON.stringify(snap);
    for (const secret of [mobile, mail, '私密联系人', '绝不能泄露的私密跟进备注', deal.requirementSummary ?? 'NONE']) {
      if (secret !== 'NONE') expect(textOut).not.toContain(secret);
    }

    // Out-of-scope account -> 403
    await expect(call('crm_get_account_snapshot', { account_id: acct.id }, toolActor(7, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });
    cleanup();
  });

  it('crm_list_deals computes exact per-deal weighted amounts and respects stagnant/closing thresholds', async () => {
    const { call, cleanup } = makeCaller();
    // Stagnant (>14 workdays) & closing soon (<=7 workdays from 2026-12-16)
    const d1 = await f.deal(4, { amount: 100_000, expectedEndDate: '2026-12-22T00:00:00.000Z' });
    await f.pg.query("UPDATE crm_deals SET stage = 'solution', probability = 30, is_key_deal = TRUE, stage_entered_at = $2 WHERE id = $1", [
      d1.id, '2026-11-15T02:00:00.000Z',
    ]);
    const d2 = await f.deal(4, { amount: 250_000, expectedEndDate: '2027-03-01T00:00:00.000Z' });
    await f.pg.query("UPDATE crm_deals SET stage = 'negotiation', probability = 70, stage_entered_at = $2 WHERE id = $1", [
      d2.id, '2026-12-15T02:00:00.000Z',
    ]);

    const all = await call('crm_list_deals', {}, toolActor(4, ['crm_sales']));
    // 100,000 * 30% + 250,000 * 70% = 30,000 + 175,000 = 205,000
    expect(all.summary).toMatchObject({
      total: 2,
      totalAmount: 350_000,
      weightedAmount: 205_000,
      stagnantCount: 1,
      closingSoonCount: 1,
      thresholds: { stagnantWorkdays: 14, closingWorkdays: 7 },
    });

    const stagnantOnly = await call('crm_list_deals', { stagnant: true, closing_soon: true }, toolActor(4, ['crm_sales']));
    expect((stagnantOnly.items as Array<Record<string, unknown>>).map(i => i.id)).toEqual([d1.id]);
    cleanup();
  });

  it('crm_list_deal_blockers checks six-step gaps strictly above 300,000 even with zero blockers and never backfills', async () => {
    const { call, cleanup } = makeCaller();
    const exact300k = await f.deal(4, { amount: 300_000 });
    const above300k = await f.deal(4, { amount: 300_001 });
    // Deliberately strip 2 milestones from above300k to test missing + lagging detection without backfill
    await f.pg.query("UPDATE crm_deals SET milestones_json = $2::jsonb WHERE id = $1", [
      above300k.id,
      JSON.stringify([{ key: 'material', label: '资料', done: true, doneAt: '2026-12-16T00:00:00.000Z', note: null },
        { key: 'insider', label: '内线', done: false, doneAt: null, note: null }]),
    ]);

    const res = await call('crm_list_deal_blockers', {}, toolActor(4, ['crm_sales']));
    expect(res.items).toEqual([]);
    const summary = res.summary as { playbookGapCount: number; playbookGaps: Array<Record<string, unknown>> };
    expect(summary.playbookGapCount).toBe(1);
    expect(summary.playbookGaps[0]).toMatchObject({
      dealId: above300k.id,
      amount: 300_001,
    });
    expect((summary.playbookGaps[0].missingSteps as unknown[]).length).toBe(4);
    expect((summary.playbookGaps[0].laggingSteps as unknown[]).length).toBe(1);
    expect(summary.playbookGaps.some(g => g.dealId === exact300k.id)).toBe(false);

    // Verify DB was NOT mutated (never backfilled)
    const [stored] = await f.rows('SELECT milestones_json FROM crm_deals WHERE id = ' + above300k.id);
    expect((stored.milestones_json as unknown[]).length).toBe(2);

    // Out-of-scope deal_id -> 403
    await expect(call('crm_list_deal_blockers', { deal_id: above300k.id }, toolActor(7, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });
    cleanup();
  });

  it('crm_browse_public_pool enforces domestic/730d isolation, zero PII, feed health gate, region lock, and single-account protection lookup', async () => {
    const { call, cleanup } = makeCaller();
    const { accountId } = await f.pooled(4, { name: '国内公海示例企业' });
    const protectedAcct = await f.account(4, { name: '近成交保护企业' });
    await f.set(protectedAcct.id, "last_deal_at = '2026-10-01T00:00:00.000Z'");
    const overseasAcct = await f.account(4, { name: '海外隔离企业' });
    await f.set(overseasAcct.id, 'has_overseas_deal = TRUE');

    // Browse domestic pool: zero PII (not even last 4 digits!)
    const browse = await call('crm_browse_public_pool', { region: 'east' }, toolActor(5, ['crm_sales']));
    expect((browse.items as unknown[]).length).toBe(1);
    expect(browse.summary).toMatchObject({ total: 1 });
    const browseJson = JSON.stringify(browse);
    for (const secret of [mobile, mobile.slice(-4), mail, '示例联系人', '近成交保护企业', '海外隔离企业']) {
      expect(browseJson).not.toContain(secret);
    }

    // Cross-region parameter for non-global role -> 403
    await expect(call('crm_browse_public_pool', { region: 'west' }, toolActor(5, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'REGION_LOCKED' });

    // Single-account protection lookup for authorized own account
    const prot = await call('crm_browse_public_pool', { protected_account_id: protectedAcct.id }, toolActor(4, ['crm_sales']));
    expect(prot.protection).toMatchObject({
      accountId: protectedAcct.id,
      protected: true,
      reasonCode: 'RECENT_DEAL_PROTECTED',
    });
    expect((prot.protection as Record<string, unknown>).protectedUntil).toBeTruthy();

    // Cannot query protection of foreign/unauthorized account -> 403
    await expect(call('crm_browse_public_pool', { protected_account_id: protectedAcct.id }, toolActor(7, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });

    // ERP feed stale/interrupted/missing -> 503 LEDGER_FEED_UNAVAILABLE
    await f.synced('failed');
    await expect(call('crm_browse_public_pool', {}, toolActor(5, ['crm_sales'])))
      .rejects.toMatchObject({ status: 503, code: 'LEDGER_FEED_UNAVAILABLE' });
    await f.synced('completed', '2026-12-10T00:00:00.000Z');
    await expect(call('crm_browse_public_pool', {}, toolActor(5, ['crm_sales'])))
      .rejects.toMatchObject({ status: 503, code: 'LEDGER_FEED_UNAVAILABLE' });
    cleanup();
  });

  it('crm_sales_digest returns deduplicated counts for self/team without reminder details or auto-reclaim', async () => {
    const { call, cleanup } = makeCaller();
    // Create an expiring account within 7 days of 90d dormancy (created 85 days ago -> 5 days remaining)
    const expAcct = await f.account(4, { name: '即将到期提醒客户' });
    const day85Ago = new Date(f.state.clock.getTime() - 85 * 86_400_000).toISOString();
    await f.pg.query('UPDATE crm_accounts SET created_at = $2, last_follow_at = $2 WHERE id = $1', [expAcct.id, day85Ago]);

    const digest = await call('crm_sales_digest', { scope: 'self' }, toolActor(4, ['crm_sales']));
    expect(digest).toMatchObject({
      scope: 'self',
      thresholds: { poolReminderDays: 7, leadOverdueWorkHours: 48, dealStagnantWorkdays: 14, dealClosingWorkdays: 7 },
      counts: { gentleReminderAccounts: 1 },
    });
    expect(digest).not.toHaveProperty('items');

    // Account was NOT auto-reclaimed
    const stored = await f.stored(expAcct.id);
    expect(String(stored.owner_id)).toBe('4');

    // Sales role requesting team scope -> 403
    await expect(call('crm_sales_digest', { scope: 'team' }, toolActor(4, ['crm_sales'])))
      .rejects.toMatchObject({ status: 403, code: 'CRM_ACCESS_DENIED' });

    // Team lead requesting team scope -> 200
    const teamDigest = await call('crm_sales_digest', { scope: 'team' }, toolActor(3, ['crm_team_lead']));
    expect(teamDigest).toMatchObject({ scope: 'team', counts: { gentleReminderAccounts: 1 } });
    cleanup();
  });

  it('blocks plaintext contact lookup without echoing input, handles timeouts, and fails closed if audit fails', async () => {
    const { call, cleanup } = makeCaller();

    // Plaintext phone/email lookup blocked with 400 and NO echo
    for (const secret of [mobile, mail]) {
      let caught: unknown;
      try {
        await call('crm_search_leads', { keyword: secret }, toolActor(4, ['crm_sales']));
      } catch (err) {
        caught = err;
      }
      expect(caught).toMatchObject({ status: 400, code: 'CONTACT_DATA_FORBIDDEN' });
      expect(String((caught as Error).message)).not.toContain(secret);
    }

    // Timeout via aborted signal -> 504 QUERY_TIMEOUT, audited with statusCode 504 and hitCount 0
    const controller = new AbortController();
    controller.abort();
    await expect(call('crm_search_leads', {}, toolActor(4, ['crm_sales']), controller.signal))
      .rejects.toMatchObject({ status: 504, code: 'QUERY_TIMEOUT' });
    const timeoutAudits = await f.rows(
      "SELECT after_json FROM sw_governance_audit_logs WHERE action = 'crm.mcp.read' ORDER BY id DESC LIMIT 1",
    );
    expect(timeoutAudits[0].after_json).toMatchObject({ statusCode: 504, hitCount: 0, errorCode: 'QUERY_TIMEOUT' });

    // Fail-closed when audit write fails
    await f.pg.exec('ALTER TABLE sw_governance_audit_logs RENAME TO sw_governance_audit_logs_bak');
    try {
      await expect(call('crm_search_leads', {}, toolActor(4, ['crm_sales'])))
        .rejects.toMatchObject({ status: 503, code: 'AUDIT_UNAVAILABLE' });
    } finally {
      await f.pg.exec('ALTER TABLE sw_governance_audit_logs_bak RENAME TO sw_governance_audit_logs');
    }
    cleanup();
  });
});
