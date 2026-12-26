import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { partnerUiActions } from '../../src/server/actions';
import { httpContext } from '../deal-fixture';
import { partnerFixture, union, type PartnerFixture } from '../workpartner-fixture';
import { masked, monday, phone, viewer } from './fixture';

let f: PartnerFixture;
const draftTool = 'crm_resolve_and_draft_followup';
const commitTool = 'crm_commit_followup';
const undoTool = 'crm_undo_followup';
const message = { text: '拜访晨光示例，沟通测试方案，电话' + phone };
const request = { headers: { 'x-request-id': 'l0-followup-01' } };
const error = (status: number, code: string) => ({ status, body: { error: { code } } });
const eventRows = () => f.rows('SELECT actor_id,wp_status,wp_draft_id,created_at FROM crm_lead_events ORDER BY id');
const setDatabaseTime = (at: Date) => f.pg.query("SELECT set_config('fixture.instant',$1,false)", [at.toISOString()]);

beforeAll(async () => {
  f = await partnerFixture();
  // Only this in-memory connection resolves the database clock to the injected instant.
  await f.pg.exec(`CREATE FUNCTION public.clock_timestamp() RETURNS timestamptz LANGUAGE sql AS
    $$ SELECT current_setting('fixture.instant')::timestamptz $$;
    SET search_path TO public, pg_catalog`);
}, 30000);
beforeEach(async () => {
  await f.start();
  viewer(f);
  f.at(monday);
  await setDatabaseTime(f.state.clock);
});
afterAll(() => f.pg.close());

async function prepare() {
  const account = await f.account(4, { name: '晨光示例有限公司' });
  const draft = await f.call(draftTool, message, request);
  expect(draft).toMatchObject({ status: 200, body: { result: { status: 'pending', replayed: false } } });
  const draft_id = draft.body.result!.draft_id;
  expect(draft_id).toEqual(expect.any(String));
  return { account, input: { draft_id, mode: 'commit', explicit_confirm: true } };
}

describe('L0-C06 signed follow-ups', () => {
  it('rejects tampering, repeated nonces and global viewer writes before creating any draft', async () => {
    const nonce = 'synthetic-nonce-L0';
    await expect(f.call(draftTool, message, { headers: { 'x-user-union-id': union(5) } }))
      .resolves.toMatchObject(error(401, 'PARTNER_SIGNATURE_INVALID'));
    expect((await f.send({ nonce })).status).toBe(200);
    await expect(f.call(draftTool, message, { nonce })).resolves.toMatchObject(error(401, 'PARTNER_REQUEST_REPLAYED'));
    for (const tool of [draftTool, commitTool, undoTool]) {
      await expect(f.call(tool, message, { user: 9 })).resolves.toMatchObject({ status: 403 });
    }
    const ui = partnerUiActions(f.read, f.service, f.accounts);
    await expect(ui.undoPartnerFollowup(httpContext('POST', 9, 'crm_global_viewer', { followupId: '1' }), async () => {}))
      .rejects.toMatchObject({ status: 403 });
    expect(await f.rows('SELECT draft_id FROM crm_wp_followup_drafts')).toEqual([]);
    expect(await eventRows()).toEqual([]);
    masked(await f.log());
  });

  it('rechecks the author, offered customer and live grant before committing', async () => {
    const { account, input } = await prepare();
    const other = await f.account(7);
    await expect(f.call(commitTool, input, { user: 5 })).resolves.toMatchObject({ status: 403 });
    await expect(f.call(commitTool, { ...input, selected_entity_key: 'account:' + other.id }))
      .resolves.toMatchObject(error(403, 'ENTITY_NOT_OFFERED'));
    await expect(f.call(commitTool, { ...input, explicit_confirm: false })).resolves.toMatchObject(error(409, 'CONFIRMATION_REQUIRED'));
    await f.pg.query('UPDATE crm_accounts SET owner_id=7 WHERE id=$1', [account.id]);
    await expect(f.call(commitTool, input)).resolves.toMatchObject({ status: 403 });
    expect(await eventRows()).toEqual([]);
    expect(await f.follow(account.id)).toBeNull();
    expect(await f.follow(other.id)).toBeNull();
    expect(await f.rows('SELECT status FROM crm_wp_followup_drafts')).toEqual([{ status: 'pending' }]);
  });

  it.each([-1, 0, 1])('uses database time for the 30 minute inclusive undo window plus %i ms', async delta => {
    const { account, input } = await prepare();
    const replay = await f.call(draftTool, message, request);
    expect(replay.body.result).toMatchObject({ draft_id: input.draft_id, replayed: true });
    const results = await Promise.all([f.call(commitTool, input), f.call(commitTool, input)]);
    const followup_id = results[0].body.result!.followup_id;
    expect(results.map(r => r.body.result!.replayed).sort()).toEqual([false, true]);
    expect(results[1].body.result!.followup_id).toBe(followup_id);
    expect(await f.follow(account.id)).toEqual(new Date(monday));
    const before = await eventRows();
    expect(before).toEqual([{ actor_id: 4, wp_status: 'active', wp_draft_id: input.draft_id, created_at: new Date(monday) }]);
    const until = new Date(Date.parse(monday) + 30 * 60000);
    expect(results[0].body.result!.undo_until).toBe(until.toISOString());
    await setDatabaseTime(new Date(until.getTime() + delta));
    const undo = (user = 4) => f.call(undoTool, { followup_id }, { user });
    await expect(undo(5)).resolves.toMatchObject({ status: 403 });
    if (delta > 0) {
      await expect(undo()).resolves.toMatchObject(error(409, 'UNDO_WINDOW_CLOSED'));
      expect(await eventRows()).toEqual(before);
      expect(await f.follow(account.id)).toEqual(new Date(monday));
    } else {
      await expect(undo()).resolves.toMatchObject({ status: 200, body: { result: { status: 'undone', followup_id } } });
      await expect(undo()).resolves.toMatchObject(error(409, 'FOLLOWUP_ALREADY_UNDONE'));
      expect(await eventRows()).toEqual([{ ...before[0], wp_status: 'undone' }]);
      expect(await f.follow(account.id)).toBeNull();
    }
    const log = await f.log();
    masked(log);
    expect(log.filter(r => r.status === 'ok').map(r => r.action)).toEqual(
      (delta > 0 ? ['prepare', 'commit'] : ['prepare', 'commit', 'undo']).map(action => 'crm.workpartner.' + action));
    expect(f.notify).not.toHaveBeenCalled();
  });
});
