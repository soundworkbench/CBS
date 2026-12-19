import { z } from 'zod';
import { version } from '../../package.json';
import { ActionError, READ_ROLES, requireRole, type Actor } from './authorization';
import type { KnowledgeService } from './knowledge';
import type { MetricService } from './metrics';
import type { OntologyService } from './service';
import { parse } from './validation';

const protocolVersion = '2025-03-26';
const string = { type: 'string' };
const uuid = { ...string, format: 'uuid' };
const strings = { type: 'array', items: string };
function tool(name: string, description: string, properties: Record<string, object>, required: string[] = []) {
  return { name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } };
}
const tools = [
  tool('ontology_search', 'Search entities, approved knowledge and active metrics.', {
    keyword: string, domain_id: string, limit: { type: 'integer', minimum: 1, maximum: 100 },
  }),
  tool('ontology_get_entity_360', 'Read an entity by entity_id or urn with its approved knowledge.', {
    entity_id: uuid, urn: string,
  }),
  tool('ontology_list_domains', 'List available knowledge domains.', {}),
  tool('ontology_propose_draft', 'Submit learned knowledge for independent review.', {
    snippet_key: string, domain_id: string, title: string, content: string, entity_ref: uuid,
    provenance_json: { type: 'object' }, visibility_roles_json: strings,
  }, ['snippet_key', 'domain_id', 'title', 'content']),
  tool('ontology_submit_feedback', 'Rate a citation using its entity_id, snippet id or metric id.', {
    ref_type: { enum: ['entity', 'snippet', 'metric'] }, ref_id: uuid, tool_name: string,
    useful: { type: 'boolean' }, note: string,
  }, ['ref_type', 'ref_id', 'tool_name', 'useful']),
  tool('ontology_query_metric', 'Run a registered metric grouped by allowed dimensions.', {
    metric_code: string, dimensions: strings,
  }, ['metric_code']),
];

const envelope = z.object({
  jsonrpc: z.literal('2.0'), method: z.string().min(1),
  id: z.union([z.string(), z.number().int().safe()]).optional(),
  params: z.record(z.unknown()).optional(),
}).strict();
const call = z.object({
  name: z.string(), arguments: z.record(z.unknown()).default({}), _meta: z.record(z.unknown()).optional(),
}).strict();

function failure(id: string | number | null, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

export class OntologyMcp {
  constructor(private readonly ontology: OntologyService, private readonly knowledge: KnowledgeService,
    private readonly metrics: MetricService) {}

  async handle(actor: Actor, body: unknown) {
    requireRole(actor, ...READ_ROLES);
    if (!Array.isArray(body)) return this.dispatch(actor, body);
    if (!body.length || body.length > 50) return failure(null, -32600, 'Invalid batch');
    const responses = [];
    for (const message of body) {
      const response = await this.dispatch(actor, message);
      if (response) responses.push(response);
    }
    return responses.length ? responses : undefined;
  }

  private async dispatch(actor: Actor, message: unknown) {
    const parsed = envelope.safeParse(message);
    if (!parsed.success) return failure(null, -32600, 'Invalid request');
    const { id, method, params } = parsed.data;
    if (id === undefined) return;
    const success = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    if (method === 'initialize') return success({
      protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'ontology-core', version },
    });
    if (method === 'tools/list') return success({ tools });
    if (method !== 'tools/call') return failure(id, -32601, 'Method not found');
    try {
      const { name, arguments: input } = parse(call, params);
      if (!tools.some(tool => tool.name === name)) return failure(id, -32602, 'Unknown tool');
      const value = await this.invoke(actor, name, input);
      return success({ content: [{ type: 'text', text: JSON.stringify(value) }] });
    } catch (error) {
      if (error instanceof ActionError) {
        if (error.status === 400) return failure(id, -32602, error.message);
        return success({ isError: true, content: [{ type: 'text', text: error.status + ' ' + error.message }] });
      }
      return failure(id, -32603, 'Internal error');
    }
  }

  private async invoke(actor: Actor, name: string, input: unknown) {
    switch (name) {
      case 'ontology_search': return this.knowledge.searchKnowledge(actor, input);
      case 'ontology_get_entity_360': {
        const result = await this.ontology.getEntity360(actor, input);
        return { ...result, snippets: await this.knowledge.forEntity(actor, result.entity.entity_id) };
      }
      case 'ontology_list_domains': return this.knowledge.listDomains(actor, input);
      case 'ontology_propose_draft': return this.knowledge.proposeDraft(actor, input);
      case 'ontology_submit_feedback': return this.knowledge.submitFeedback(actor, input);
      case 'ontology_query_metric': return this.metrics.queryMetric(actor, input);
      default: throw new ActionError(400, 'Unknown tool');
    }
  }
}
