import { DEAL_STAGE_KEYS, DEAL_TRANSITIONS, OPEN_STAGES, type DealStage } from '../../../shared/deal-domain';
import { isReadOnlyCrmRole } from '../../../shared/roles';
import type { CrmActor } from '../../access';
import type { AccountStore } from '../../account-store';
import type { DealService } from '../../deal-service';
import { LeadError, oneOf, requestHash, strictInput, type Input } from '../../lead-input';
import { Binds, type Row } from '../../lead-store';
import { loadConfig, type Config } from './config';

const activity = `a.target_type='crm_deal' AND a.status='ok'
  AND a.action IN ('crm.deal.create','crm.deal.stage','crm.deal.reopen')`;
const reached = "coalesce(a.after_json->>'stage',a.after_json->>'to')";
const drill = ['reachedStage', 'period'];
type View = Awaited<ReturnType<DealService['query']['scopeOf']>>;

function periodSql(unit: 'month' | 'quarter', offset: number, binds: Binds) {
  const pattern = unit === 'month' ? 'YYYY-MM' : 'YYYY-"Q"Q';
  return `coalesce(to_char((expected_end_date AT TIME ZONE 'UTC') + ${binds.add(offset)}::int *
    interval '1 minute', '${pattern}'), 'undated')`;
}

function integer(value: unknown, fallback: number, max: number) {
  if (value === undefined) return fallback;
  if (!/^[1-9]\d*$/.test(String(value)) || Number(value) > max) throw new LeadError(400, 'INVALID_PAGE');
  return Number(value);
}

export function createForecast(store: AccountStore, { query }: DealService) {
  const { run } = store;
  function where(input: Input, view: View, config: Config, binds: Binds) {
    const conditions = [query.whereDeals(input, view.scope, binds)];
    if (input.reachedStage !== undefined) {
      const key = oneOf(input.reachedStage, DEAL_STAGE_KEYS);
      conditions.push(`EXISTS (SELECT 1 FROM sw_governance_audit_logs a WHERE ${activity}
        AND a.target_id=crm_deals.id::text AND ${reached}=${binds.add(key)})`);
    }
    if (input.period !== undefined) {
      const p = input.period;
      if (typeof p !== 'string' || !/^(undated|\d{4}-(0[1-9]|1[0-2]|Q[1-4]))$/.test(p)) throw new LeadError(400, 'INVALID_PERIOD');
      conditions.push('stage=ANY(' + binds.add(OPEN_STAGES) + '::text[])',
        periodSql(p.includes('Q') ? 'quarter' : 'month', config.calendar.utcOffsetMinutes, binds) + '=' + binds.add(p));
    }
    return conditions.join(' AND ');
  }

  async function context(actor: CrmActor, input: Input) {
    const view = await query.scopeOf(actor, input);
    const config = await loadConfig(store);
    const filters = { ...input, view: view.scope.view };
    const filterVersion = requestHash('forecast', filters);
    const invalidStages = DEAL_STAGE_KEYS.filter(key => config.probability(key) === null);
    return { view, config, meta: { view: view.scope.view, filterVersion, configVersion: config.configVersion,
      invalidStages, warning: invalidStages.length ? '阶段赢率配置异常' : null } };
  }

  // The source has exactly one row per deal. Never join activity or line items into the money aggregation.
  function source(input: Input, view: View, config: Config, binds: Binds) {
    const odds = Object.fromEntries(config.stages.map(({ key }) => [key, config.probability(key)]));
    return `SELECT id, stage, amount, expected_end_date,
      (${binds.add(JSON.stringify(odds))}::jsonb ->> stage)::numeric AS probability
      FROM crm_deals WHERE ${where(input, view, config, binds)}`;
  }
  const sums = `sum(amount)::text AS amount,
    CASE WHEN bool_and(probability IS NOT NULL) THEN round(sum(amount * probability) / 100,2)::text END AS weighted`;

  async function forecast(actor: CrmActor, raw: unknown) {
    const input = strictInput(raw, [...query.filters, ...drill, 'unit']);
    const unit = oneOf(input.unit ?? 'month', ['month','quarter'] as const);
    const { view, config, meta } = await context(actor, input);
    const binds = new Binds();
    const scoped = source(input, view, config, binds);
    const keys = binds.add(config.stages.map(stage => stage.key));
    const period = periodSql(unit, config.calendar.utcOffsetMinutes, binds);
    // An earlier first visit followed by any later visit is a conversion, even after a rollback.
    const rows = await run(`WITH scoped AS MATERIALIZED (${scoped}),
      stages AS (SELECT key, lag(key) OVER (ORDER BY ord) AS previous
        FROM unnest(${keys}::text[]) WITH ORDINALITY AS s(key,ord)),
      history AS (SELECT d.id, ${reached} AS key,
        row_number() OVER (PARTITION BY d.id ORDER BY a.created_at,a.id) AS step
        FROM scoped d JOIN sw_governance_audit_logs a ON a.target_id=d.id::text WHERE ${activity}),
      visits AS (SELECT id,key,min(step) AS first_visit,max(step) AS last_visit FROM history GROUP BY id,key)
      SELECT 'stage' AS kind,s.key,count(v.id)::int AS count,
        count(p.id) FILTER (WHERE p.first_visit < v.last_visit)::int AS converted,
        NULL::text AS amount,NULL::text AS weighted
        FROM stages s LEFT JOIN visits v ON v.key=s.key LEFT JOIN visits p ON p.id=v.id AND p.key=s.previous
        GROUP BY s.key
      UNION ALL
      SELECT 'period', ${period}, count(*)::int, NULL::int, ${sums}
        FROM scoped WHERE stage=ANY(${binds.add(OPEN_STAGES)}::text[]) GROUP BY 2 ORDER BY 2`, binds.values);
    const counts = new Map(rows.filter(row => row.kind === 'stage').map(row => [row.key, row]));
    const funnel = config.stages.map(({ key, label }, i) => {
      const row = counts.get(key)!;
      const denominator = i ? Number(counts.get(config.stages[i - 1].key)?.count) : 0;
      return { key, label, count: Number(row.count), converted: Number(row.converted), denominator,
        conversionRate: denominator ? Number(row.converted) / denominator : null, filter: { reachedStage: key } };
    });
    const periods = rows.filter(row => row.kind === 'period').map(row => ({
      period: row.key, count: Number(row.count), amount: row.amount, weightedAmount: row.weighted,
      filter: { period: row.key },
    }));
    return { ...meta, unit, funnel, periods };
  }

  async function items(rows: Row[], view: View, config: Config) {
    const masked = view.scope.actor.roles.every(isReadOnlyCrmRole);
    return (await query.present(rows, view)).map(item => {
      const probability = config.probability(item.stage);
      const weightedAmount = probability === null ? null : Number((BigInt(Math.round(item.amount * 100)) *
        BigInt(probability) + 50n) / 100n) / 100;
      const visible = masked ? { ...item, name: '***', ownerName: null, ownerId: null, createdBy: null,
        account: { id: item.account.id, name: null, masked: true }, attachments: [], requirementSummary: null,
        reviewSummary: null, winLossReason: null, orderNo: null, nextAction: null, milestones: [], strategicTags: [] } : item;
      return { ...visible, probability, weightedAmount };
    });
  }

  async function list(actor: CrmActor, raw: unknown) {
    const { page: p, pageSize: size, ...input } = strictInput(raw, [...query.filters, ...drill, 'page', 'pageSize']);
    const page = integer(p, 1, 100000);
    const pageSize = integer(size, 20, 100);
    const { view, config, meta } = await context(actor, input);
    const binds = new Binds();
    const sql = where(input, view, config, binds);
    const [count] = await run('SELECT count(*)::int AS total FROM crm_deals WHERE ' + sql, binds.values);
    const rows = await run('SELECT *, ' + query.starredSql(view.scope.union, binds) + ' AS starred FROM crm_deals WHERE ' +
      sql + ' ORDER BY updated_at DESC,id DESC LIMIT ' + binds.add(pageSize) + ' OFFSET ' + binds.add((page - 1) * pageSize), binds.values);
    return { ...meta, page, pageSize, total: Number(count.total), items: await items(rows, view, config) };
  }

  async function board(actor: CrmActor, raw: unknown) {
    const input = strictInput(raw, [...query.filters, ...drill]);
    const { view, config, meta } = await context(actor, input);
    const binds = new Binds();
    const totals = await run(`SELECT stage,count(*)::int AS count, ${sums} FROM (${source(input, view, config, binds)}) scoped GROUP BY stage`, binds.values);
    const page = new Binds();
    const rows = await run(`SELECT * FROM (SELECT *, ${query.starredSql(view.scope.union, page)} AS starred,
      row_number() OVER (PARTITION BY stage ORDER BY updated_at DESC,id DESC) AS stage_rank
      FROM crm_deals WHERE ${where(input, view, config, page)}) board WHERE stage_rank<=50 ORDER BY stage_rank`, page.values);
    const visible = await items(rows, view, config);
    return { ...meta, stages: config.stages.map(({ key, label }) => {
      const sum = totals.find(row => row.stage === key);
      const probability = config.probability(key);
      return { key, label, probability, transitions: DEAL_TRANSITIONS[key], count: Number(sum?.count ?? 0),
        amount: Number(sum?.amount ?? 0), weightedAmount: probability === null ? null : Number(sum?.weighted ?? 0),
        items: visible.filter(item => item.stage === key) };
    }) };
  }
  return { forecast, list, board };
}
