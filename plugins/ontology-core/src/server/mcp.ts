import { z } from 'zod';
import { version } from '../../package.json';
import { canReadOntology } from '../roles';
import type { McpToolProvider, McpToolTier } from '../../../workbench-shell/src/shared/server-registry';
import { ActionError, READ_ROLES, requireRole, type Actor } from './authorization';
import type { KnowledgeService } from './knowledge';
import type { MetricService } from './metrics';
import type { OntologyService } from './service';
import { parse } from './validation';

const string = { type: 'string' };
const nullable = { type: ['string', 'null'] };
const strings = { type: 'array', items: string };
const paging = {
  limit: { type: 'integer', minimum: 1, maximum: 100 },
  offset: { type: 'integer', minimum: 0, maximum: 100000 },
};
const request = z.object({
  jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number().int()]).optional(),
  method: z.string().min(1), params: z.record(z.unknown()).optional(),
}).strict();
const call = z.object({
  name: z.string(), arguments: z.record(z.unknown()).default({}), _meta: z.record(z.unknown()).optional(),
}).strict();

function failure(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function ontologyTools(service: OntologyService, knowledge: KnowledgeService, metrics: MetricService) {
  function tool(name: string, tier: McpToolTier, description: string, properties: object, required: string[],
    run: (actor: Actor, args: unknown) => Promise<unknown>, legacyAliases?: string[]) {
    return {
      name, tier, description, legacyAliases, run,
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
    };
  }
  return [
    tool('ontology_search', 'read', 'Search entities, approved snippets and active metrics.', {
      query: string, domain_id: string, ...paging,
    }, [], (actor, args) => knowledge.searchKnowledge(actor, args)),
    tool('ontology_get_entity_360', 'read', 'Read an entity by ID or URN with approved snippets.', {
      entity_id: { type: 'string', format: 'uuid' }, urn: string,
    }, [], async (actor, args) => {
      const detail = await service.getEntity360(actor, args);
      return { ...detail, snippets: await knowledge.entitySnippets(actor, detail) };
    }),
    tool('ontology_list_domains', 'read', 'List visible knowledge domains.', {}, [],
      (actor, args) => knowledge.listDomains(actor, args)),
    tool('ontology_preview_draft_impact', 'read', 'Preview the impact of a visible draft without changing it.', {
      draft_id: { type: 'string', format: 'uuid' },
    }, ['draft_id'], (actor, args) => knowledge.previewDraftImpact(actor, args), ['preview_draft_impact']),
    tool('ontology_propose_draft', 'controlled_write', 'Submit a learned draft for independent review.', {
      snippet_key: string, domain_id: string, title: string, content: string, entity_ref: nullable,
      target_entity_id: { type: 'string', format: 'uuid' }, scope: { type: 'string', enum: ['entity', 'domain'] },
      visibility_roles_json: strings, provenance_json: { type: 'object' },
    }, ['snippet_key', 'domain_id', 'title', 'content'], (actor, args) => knowledge.proposeDraft(actor, args)),
    tool('ontology_submit_feedback', 'controlled_write', 'Record usefulness against an entity ID, snippet ID or metric ID.', {
      ref_type: { type: 'string', enum: ['entity', 'snippet', 'metric'] }, ref_id: { type: 'string', format: 'uuid' },
      tool_name: string, useful: { type: 'boolean' }, note: nullable,
    }, ['ref_type', 'ref_id', 'tool_name', 'useful'], (actor, args) => knowledge.submitFeedback(actor, args)),
    tool('ontology_query_metric', 'read', 'Group a registered read-only metric by allowed dimensions.', {
      metric_code: string, dimensions: strings,
    }, ['metric_code'], (actor, args) => metrics.queryMetric(actor, args)),
  ];
}

export function createOntologyMcpProvider(
  service: OntologyService, knowledge: KnowledgeService, metrics: MetricService,
): McpToolProvider {
  return {
    domainId: 'platform',
    namespacePrefixes: ['ontology_'],
    canAccess: actor => canReadOntology(actor.roles),
    tools: ontologyTools(service, knowledge, metrics).map(({ run, ...definition }) => ({
      ...definition,
      execute: (args, { actor }) => run({ id: actor.userId, roles: [...actor.roles] }, args),
    })),
  };
}

export function createMcp(service: OntologyService, knowledge: KnowledgeService, metrics: MetricService) {
  const tools = ontologyTools(service, knowledge, metrics).map(({ name, legacyAliases, description, inputSchema, run }) => ({
    descriptor: { name: legacyAliases?.[0] ?? name, description, inputSchema },
    run,
  }));

  async function dispatch(actor: Actor, message: unknown) {
    const parsed = request.safeParse(message);
    if (!parsed.success) return failure(null, -32600, 'Invalid Request');
    const { method, id, params } = parsed.data;
    // notifications/initialized and other notifications never receive a JSON-RPC reply.
    if (id === undefined) return null;
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    try {
      switch (method) {
        case 'initialize':
          return reply({
            protocolVersion: '2025-03-26', capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'ontology-core', version },
          });
        case 'tools/list':
          return reply({ tools: tools.map(item => item.descriptor) });
        case 'tools/call': {
          const args = parse(call, params);
          const target = tools.find(item => item.descriptor.name === args.name);
          if (!target) return failure(id, -32602, 'Unknown tool');
          const result = await target.run(actor, args.arguments);
          return reply({ content: [{ type: 'text', text: JSON.stringify(result) }] });
        }
        default:
          return failure(id, -32601, 'Method not found');
      }
    } catch (error) {
      if (error instanceof ActionError) {
        if (error.status === 401 || error.status === 403) throw error;
        if (error.status === 400) return failure(id, -32602, 'Invalid params');
        return reply({ isError: true, content: [{ type: 'text', text: error.message }] });
      }
      return failure(id, -32603, 'Internal error');
    }
  }

  return async (actor: Actor, input: unknown) => {
    requireRole(actor, ...READ_ROLES);
    parse(z.unknown(), input);
    if (!Array.isArray(input)) return dispatch(actor, input);
    if (!input.length) return failure(null, -32600, 'Invalid Request');
    const responses = [];
    for (const message of input) {
      const response = await dispatch(actor, message);
      if (response) responses.push(response);
    }
    return responses.length ? responses : null;
  };
}
