import { POOL_LOCK_DAYS } from '../shared/account-domain';
import { CLOSED_STAGES } from '../shared/deal-domain';
import { INSIGHT_DRILLS } from '../shared/pool-domain';
import type { CrmActor } from './access';
import type { AccountStore } from './account-store';
import { LeadError, oneOf, optionalDate, strictInput } from './lead-input';
import { Binds, hasManagementView, scopeFilter } from './lead-store';
import type { PoolAction } from './pool-settings';
import { DAY, DOMESTIC, iso, maskName } from './pool-store';

const DEFAULT_WINDOW = 30 * DAY;
const MAX_WINDOW = 366 * DAY;
const DRILL_LIMIT = 200;

// Figures about claims and what became of them. The scope goes by the member who claimed and the team at that time,
// so a customer that went back to the pool still counts where it was claimed.
export function createPoolInsights(run: AccountStore['run'], names: (ids: readonly string[]) => Promise<Map<string, string>>,
  authorize: (actor: CrmActor, action: PoolAction) => Promise<CrmActor>, clock: () => Date) {
  interface Window { from: string; to: string }

  // One row per member and customer, with the latest claim. The columns carry the names the shared scope filter expects.
  const claims = ({ from, to }: Window, binds: Binds) => 'WITH claims AS (SELECT DISTINCT ON (e.account_id, e.user_id) e.account_id, ' +
    'e.user_id AS owner_id, e.created_at AS claimed_at, crm_accounts.product_line, crm_accounts.region_code, ' +
    "e.detail->>'department' AS department, e.detail->>'team' AS team, crm_accounts.name, " +
    'COALESCE(crm_accounts.owner_id = e.user_id AND crm_accounts.last_follow_at > e.created_at, FALSE) AS activated, ' +
    'EXISTS (SELECT 1 FROM crm_deals d WHERE d.account_id = e.account_id AND d.deleted_at IS NULL AND d.created_at >= e.created_at ' +
    'AND d.owner_id = e.user_id AND d.stage <> ALL(' + binds.add(CLOSED_STAGES) + '::text[])) AS converted ' +
    "FROM crm_pool_events e JOIN crm_accounts ON crm_accounts.id = e.account_id WHERE e.action IN ('claim', 'assign') AND " +
    'e.created_at >= ' + binds.add(from) + '::timestamptz AND e.created_at < ' + binds.add(to) + '::timestamptz AND ' + DOMESTIC +
    ' ORDER BY e.account_id, e.user_id, e.created_at DESC) ';

  const protectedSql = ({ to }: Window, binds: Binds) => 'crm_accounts.merged_into_id IS NULL AND crm_accounts.owner_id > 0 AND ' + DOMESTIC +
    ' AND crm_accounts.last_deal_at <= ' + binds.add(to) + '::timestamptz AND crm_accounts.last_deal_at >= ' +
    binds.add(new Date(Date.parse(to) - POOL_LOCK_DAYS * DAY).toISOString()) + '::timestamptz';

  return {
    async poolInsights(actor: CrmActor, raw: unknown) {
      const input = strictInput(raw, ['from', 'to', 'drill']);
      const drill = input.drill === undefined ? null : oneOf(input.drill, INSIGHT_DRILLS);
      const scoped = await authorize(actor, 'pool.insights_read');
      const view = hasManagementView(scoped) ? 'management' : 'personal';
      const to = optionalDate(input, 'to') ?? clock().toISOString();
      const from = optionalDate(input, 'from') ?? new Date(Date.parse(to) - DEFAULT_WINDOW).toISOString();
      const length = Date.parse(to) - Date.parse(from);
      if (length <= 0 || length > MAX_WINDOW) throw new LeadError(400, 'INVALID_WINDOW');
      const window = { from, to };

      const counting = new Binds();
      const groups = await run(claims(window, counting) + 'SELECT department, team, count(*)::int AS claimed, ' +
        'count(*) FILTER (WHERE activated)::int AS activated, count(*) FILTER (WHERE converted)::int AS converted FROM claims WHERE ' +
        scopeFilter(scoped, view, counting) + ' GROUP BY department, team ORDER BY claimed DESC, department, team', counting.values);
      const keeping = new Binds();
      const [kept] = await run('SELECT count(*)::int AS total FROM crm_accounts WHERE ' + protectedSql(window, keeping) + ' AND ' +
        scopeFilter(scoped, view, keeping), keeping.values);
      const rate = (activated: number, claimed: number) => claimed ? Math.round(activated / claimed * 10_000) / 10_000 : null;
      const teams = groups.map(row => {
        const [claimed, activated, deals] = [Number(row.claimed), Number(row.activated), Number(row.converted)];
        return { department: row.department as string, team: row.team as string, claimed, activated, activationRate: rate(activated, claimed), deals };
      });
      const sum = (key: 'claimed' | 'activated' | 'deals') => teams.reduce((total, team) => total + team[key], 0);
      const summary = {
        claimed: sum('claimed'), activated: sum('activated'), activationRate: rate(sum('activated'), sum('claimed')), deals: sum('deals'),
        protectedAtEnd: Number(kept.total),
      };
      if (!drill) return { window, view, summary, teams, items: null };

      const binds = new Binds();
      const rows = drill === 'protected'
        ? await run('SELECT id AS account_id, name, owner_id, last_deal_at AS at FROM crm_accounts WHERE ' + protectedSql(window, binds) + ' AND ' +
          scopeFilter(scoped, view, binds) + ' ORDER BY last_deal_at, id LIMIT ' + DRILL_LIMIT, binds.values)
        : await run(claims(window, binds) + 'SELECT account_id, name, owner_id, claimed_at AS at FROM claims WHERE ' + scopeFilter(scoped, view, binds) +
          (drill === 'activated' ? ' AND activated' : drill === 'deals' ? ' AND converted' : '') + ' ORDER BY claimed_at DESC, account_id LIMIT ' +
          DRILL_LIMIT, binds.values);
      const members = await names(rows.map(row => String(row.owner_id)));
      return {
        window, view, summary, teams,
        items: rows.map(row => ({
          accountId: String(row.account_id), maskedName: maskName(row.name), ownerName: members.get(String(row.owner_id)) ?? '未命名成员',
          at: iso(row.at),
        })),
      };
    },
  };
}
