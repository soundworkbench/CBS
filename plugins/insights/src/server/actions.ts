import { urnPrefix } from './organization';
import { exhibitionCalendar } from './exhibitions';
import { marketCatalog, marketTrends } from './markets';
import { z } from 'zod';
import { generateDigest, generateDigestInput, listDigests, listDigestsInput } from './digests';
import { batchFollow, batchFollowInput, followInput, listFollows, listNews, newsInput } from './reader';
import { listCatalog } from './catalog';
import { createLandingCache, type LandingAction } from './landing-cache';
import { FOLLOW_TABLE, TRIAGE_TABLE } from './collections';
import { conversionInput, convert } from './ontology-conversions';
import { fetchProductImage } from './product-image';
import { INSIGHTS_SYNC_SECTIONS, SyncSectionSchema } from './sync/contracts';
import { buildInsightsUrn } from './sync/ontology-bridge';
import type { InsightsSyncScheduler } from './sync/scheduler';
import { SyncError } from './sync/sync-engine';
import {
  InsightsData, listInput, model, sourceId, taxonomyType, text, triageStatuses, triageText, WorkbenchError,
} from './workbench-data';

export const WORKBENCH_RESOURCE = 'insightsWorkbench';
type State = { currentUser?: { id?: unknown }; currentRole?: unknown; currentRoles?: unknown };
export interface ActionContext {
  state?: State;
  action?: { params?: { values?: unknown } };
  request: { method: string; query?: Record<string, unknown> };
  body: unknown;
  withoutDataWrapping?: boolean;
  set(name: string, value: string): void;
  throw(status: number, message: string): never;
}
export type WorkbenchHandler = (ctx: ActionContext, next: () => Promise<unknown>) => Promise<unknown>;

export function ownerId(state?: State) {
  const id = state?.currentUser?.id;
  if (typeof id !== 'string' && typeof id !== 'number') return null;
  return /^[1-9]\d{0,18}$/.test(String(id)) ? String(id) : null;
}

function canSync(state?: State) {
  const roles = state?.currentRole === '__union__' && Array.isArray(state.currentRoles)
    ? state.currentRoles : [state?.currentRole];
  return roles.some((role) => role === 'root' || role === 'admin');
}

const syncInput = z.object({
  sections: z.union([SyncSectionSchema, z.array(SyncSectionSchema).min(1).max(INSIGHTS_SYNC_SECTIONS.length)]).optional(),
  section: SyncSectionSchema.optional(),
  forceFullResync: z.boolean().default(false),
}).strict().refine(({ sections, section }) => !(sections && section));
const triageInput = z.object({
  section: SyncSectionSchema, sourceId, nodeType: taxonomyType.optional(),
  status: z.enum([...triageStatuses, 'unreviewed']).nullable(), note: triageText(2000).nullable().optional(),
  tags: z.array(triageText(48)).max(12).optional(),
}).strict().refine(({ section, nodeType, status }) =>
  (section === 'taxonomy') === Boolean(nodeType) && (status !== null || section === 'news' || section === 'tenders'));

type Env = Readonly<Record<string, string | undefined>>;
export function createWorkbenchActions(
  data: InsightsData, sync: InsightsSyncScheduler, resourceManager: object, env: Env, fetcher?: typeof fetch,
) {
  const pages = createLandingCache(data, sync);
  function action<Input extends object>(method: 'GET' | 'POST', schema: z.ZodType<Input, z.ZodTypeDef, unknown>,
    run: (input: Input, user: string, ctx: ActionContext) => Promise<unknown>,
    options: { admin?: boolean; binary?: boolean; landing?: LandingAction } = {},
  ): WorkbenchHandler {
    return async (ctx, next) => {
      ctx.set('Cache-Control', 'private, no-store');
      const user = ownerId(ctx.state);
      if (!user) return ctx.throw(401, 'authentication_required');
      if (options.admin && !canSync(ctx.state)) ctx.throw(403, 'sync_role_required');
      if (ctx.request.method !== method) ctx.throw(405, 'method_not_allowed');
      const raw = method === 'POST' ? ctx.action?.params?.values ?? {} : ctx.request.query ?? {};
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return ctx.throw(400, 'invalid_parameters');
      try {
        const load = () => run(parsed.data, user, ctx);
        const result = await (method === 'GET' && options.landing
          ? pages.read(options.landing, parsed.data, user, canSync(ctx.state), load) : load());
        if (method === 'POST') {
          pages.clear();
          data.invalidateOverview(user);
        }
        ctx.withoutDataWrapping = true;
        ctx.body = options.binary ? result : { data: result };
      } catch (error) {
        if (error instanceof WorkbenchError) ctx.throw(error.status, error.code);
        if (error instanceof SyncError) ctx.throw(503, error.code);
        if (error instanceof z.ZodError) ctx.throw(422, 'source_not_ready');
        ctx.throw(500, 'insights_action_failed');
      }
      return next();
    };
  }

  return {
    overview: action('GET', z.object({}).strict(), async (_, user, ctx) => ({
      ...await data.overview(user, sync), canSync: canSync(ctx.state),
    })),
    list: action('GET', z.preprocess((value) => {
      if (value && typeof value === 'object' && 'compare' in value && typeof value.compare === 'string') {
        try { return { ...value, compare: JSON.parse(value.compare) as unknown }; } catch { return value; }
      }
      return value;
    }, listInput), async (input, user) => {
      if (input.report === 'exhibition_calendar') return exhibitionCalendar(data, user, input.sourceId);
      const revision = sync.marketCatalogRevision;
      if (input.report === 'market_catalog') return marketCatalog(data, input.section, input.sourceId, revision);
      if (input.catalog) return listCatalog(data, input, user, Date.now(), sync.companyCatalogRevision);
      const [page, trends, coverage] = await Promise.all([
        data.list(input, user), input.report ? marketTrends(data, revision) : undefined,
        input.report ? marketCatalog(data, input.section, undefined, revision) : undefined,
      ]);
      return { ...page, trends: trends && { ...trends, coverage: (coverage?.items ?? []).map((row) => ({
        code: row.sourceId, label: text(row.payload.name) || row.sourceId, count: row.companyCount,
        products: row.productCount, activity: row.activityCount,
      })).sort((a, b) => b.count - a.count || b.products - a.products || b.activity - a.activity).slice(0, 10) } };
    }, { landing: 'list' }),
    listNews: action('GET', newsInput, (input, user) => listNews(data, user, input), { landing: 'listNews' }),
    listFollows: action('GET', z.object({}).strict(), (_, user) => listFollows(data, user)),
    batchFollow: action('POST', batchFollowInput, (input, user) => batchFollow(data, user, input)),
    listDigests: action('GET', listDigestsInput, (input, _, ctx) => listDigests(data, input, canSync(ctx.state)),
      { landing: 'listDigests' }),
    generateDigest: action('POST', generateDigestInput, (input, user) => generateDigest(data, user, input), { admin: true }),
    syncNow: action('POST', syncInput, async ({ sections, section, forceFullResync }) => {
      const selected = typeof sections === 'string' ? [sections] : sections ?? (section ? [section] : INSIGHTS_SYNC_SECTIONS);
      const results = await sync.run(selected, forceFullResync);
      if (!results) throw new WorkbenchError(409, 'sync_in_progress');
      return { results };
    }, { admin: true }),
    triage: action('POST', triageInput, async (input, user) => {
      const { section, nodeType, status, note, tags } = input;
      const sourceUrn = buildInsightsUrn(section, nodeType ? nodeType + ':' + input.sourceId : input.sourceId, 4096);
      const records = model(data.db, TRIAGE_TABLE)!;
      const now = new Date();
      const currentStatus = await data.db.sequelize.transaction(async (transaction) => {
        await data.findEntity(section, input.sourceId, nodeType, transaction);
        const where = { user_id: user, source_urn: sourceUrn };
        if (status === null) {
          const record = await records.findOne({ where: { ...where, status: 'watchlist' }, transaction, lock: true });
          if (!record) return null;
          const current = record.get({ plain: true });
          const previous = current.previous_status ?? (current.note || (Array.isArray(current.tags) && current.tags.length) ? 'unreviewed' : null);
          if (previous) await record.update({ status: previous, previous_status: null, updated_at: now }, { transaction });
          else await records.destroy({ where: { ...where, status: 'watchlist' }, transaction });
          return previous;
        }
        const values = {
          status, updated_at: now, ...(note !== undefined ? { note } : {}), ...(tags ? { tags: [...new Set(tags)] } : {}),
        };
        const [, created] = await records.findOrCreate({
          where, defaults: { note: null, tags: [], ...values, created_at: now }, transaction,
        });
        if (!created) {
          const locked = await records.findOne({ where, transaction, lock: true });
          if (!locked) throw new WorkbenchError(409, 'triage_changed');
          const current = locked.get({ plain: true });
          await locked.update({
            ...values, previous_status: status === 'watchlist'
              ? (current.status === 'watchlist' ? current.previous_status : current.status) ?? null : null,
          }, { transaction });
        }
        return status;
      });
      return { sourceUrn, status, ...(status === null && { currentStatus }) };
    }),
    toggleFollow: action('POST', followInput, async (input, user) => {
      const { target_type, target_key, label } = input;
      if (input.following !== undefined) {
        const target = { target_type, target_key };
        await batchFollow(data, user, input.following ? { add: [{ ...target, label }], remove: [] } : { add: [], remove: [target] });
        return { following: input.following, ...target };
      }
      const sourceUrn = urnPrefix + 'follow:' + target_type + ':' + encodeURIComponent(target_key);
      const follows = model(data.db, FOLLOW_TABLE)!;
      const where = { user_id: user, target_type, target_key };
      const following = await data.db.sequelize.transaction(async (transaction) => {
        const [, created] = await follows.findOrCreate({
          where, defaults: { source_urn: sourceUrn, label, created_at: new Date() }, transaction,
        });
        if (!created) {
          await follows.destroy({ where, transaction });
          return false;
        }
        return true;
      });
      return { following, target_type, target_key };
    }),
    convertToOntology: action('POST', conversionInput, (input, user, ctx) =>
      convert(data, input, user, resourceManager, ctx)),
    productImage: action('GET', z.object({ source_id: sourceId, kind: z.enum(['logo', 'sourceLogo', 'cover']).optional() }).strict(), async ({ source_id, kind }, _, ctx) => {
      ctx.set('X-Content-Type-Options', 'nosniff');
      const { type, stream } = await fetchProductImage(data, source_id, env, fetcher, kind);
      ctx.set('Content-Type', type);
      return stream;
    }, { binary: true }),
  };
}
