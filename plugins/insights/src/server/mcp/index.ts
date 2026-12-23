import {
  serverMcpRegistry, type McpToolActor, type McpToolProvider,
} from '../../../../workbench-shell/src/shared/server-registry';
import { get, list, missing, search, taxonomy, updated, type Mirror } from './data';
import { parse, schemas, type Input, type Tool } from './inputs';
import { daily, headlines, story } from './news';
import { canReadInsights, insightsMcpAccess, type InsightsPolicy } from '../roles';

export { serverMcpRegistry };

interface Options {
  requestPolicy?: () => InsightsPolicy;
  legacyDataPrefix?: string;
  legacyPublicPrefix?: string;
}

// The gateway resolves the user's current DB grants on every authenticated request.
function validActor(actor: McpToolActor) {
  return typeof actor?.userId === 'string' && /^[1-9]\d{0,18}$/.test(actor.userId) &&
    Array.isArray(actor.roles) && actor.roles.length > 0 && actor.roles.every(role => typeof role === 'string' &&
      /^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,79}$/.test(role) && !/^(guest|anonymous|__union__)$/i.test(role));
}

type Handler = (mirror: Mirror, input: Input, signal: AbortSignal) => Promise<object>;
const handlers: Record<Tool, [string, Handler]> = {
  data_list: ['List mirror records by section and filters.', list],
  data_get: ['Get one mirror record by source ID.', async (mirror, input) => {
    const body = await get(mirror, input.section, input.id);
    return body ? { items: [body] } : missing;
  }],
  data_search: ['Search visible mirror records across sections.', search],
  data_updated_since: ['Read changes and deletions since an ISO timestamp, 24h or 7d.', updated],
  data_taxonomy: ['Read the full classification snapshot.', (mirror, _, signal) => taxonomy(mirror, signal)],
  get_latest: ['Read recent selected or all visible news.', headlines],
  search: ['Search seven days of news, preferring selected stories.', headlines],
  get_story: ['Read a story and related coverage.', (mirror, input, signal) => story(mirror, input.public_id, signal)],
  get_daily: ['Read the latest or a dated published daily digest.', (mirror, input) => daily(mirror, input.date)],
};

export function createInsightsMcpProvider(mirror: Mirror, options: Options = {}): McpToolProvider {
  return {
    domainId: 'insights', namespacePrefixes: ['insight_'],
    canAccess: actor => validActor(actor) && canReadInsights(actor.roles, options.requestPolicy?.()),
    tools: (Object.keys(handlers) as Tool[]).map(key => {
      const [description, run] = handlers[key];
      const prefix = (key.startsWith('data_') ? options.legacyDataPrefix : options.legacyPublicPrefix)?.trim();
      return {
        name: 'insight_' + key, description, tier: 'read', inputSchema: schemas[key],
        legacyAliases: prefix ? [prefix + '_' + key.replace(/^data_/, '')] : [],
        async execute(args, { actor, signal }) {
          if (!validActor(actor) || !await insightsMcpAccess(mirror.data.db, actor.userId, actor.roles)) {
            throw new Error('access_denied');
          }
          signal.throwIfAborted();
          const result = await run(mirror, parse(key, args), signal);
          signal.throwIfAborted();
          // The shared gateway masks thrown exceptions. Preserve domain errors in the tool result.
          if ('error' in result) return result;
          return { ...result, _trust: { source: 'insights', untrusted: true } };
        },
      };
    }),
  };
}
