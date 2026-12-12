import { z } from 'zod';
import { ActionError } from './authorization';
import type { OntologyConfig } from './config';
import { parse } from './validation';

const key = z.string().trim().min(1).max(180);
const record = z.object({
  urn: z.string().max(255).regex(/^urn:[a-zA-Z0-9][a-zA-Z0-9-]*:[!-~]+$/),
  source_system: key,
  model_code: key.nullable().optional(),
  display_name: z.string().max(250).nullable().optional(),
  sap_code: key.nullable().optional(),
  model_id: z.string().uuid().nullable().optional(),
  source_sku: key.nullable().optional(),
  planning_node_key: key.nullable().optional(),
  valid_at: z.string().datetime({ offset: true }).nullable().optional(),
}).strict();
const request = z.object({ left: z.array(record).max(300), right: z.array(record).max(300) }).strict();
const response = z.object({
  dry_run: z.literal(true),
  counts: z.object({
    auto_link_candidate: z.number().int().nonnegative(),
    conflict: z.number().int().nonnegative(),
    reject: z.number().int().nonnegative(),
  }).strict(),
  results: z.array(z.object({
    route: z.enum(['auto_link_candidate', 'conflict', 'reject']),
    collection: z.enum(['ont_product_sku_links', 'ont_entity_conflict_queue']).nullable(),
    candidate_a_urn: z.string(), candidate_b_urn: z.string(),
    match_probability: z.number().min(0).max(1),
    waterfall_weights_json: z.record(z.number().finite()),
    payload: z.record(z.unknown()).nullable(),
  }).strict()).max(90_000),
}).strict();

export async function previewReconciliation(config: OntologyConfig, input: unknown, fetcher = fetch) {
  const payload = parse(request, input);
  const url = new URL('reconcile', config.ONTOLOGY_SPLINK_WORKER_URL.replace(/\/?$/, '/'));
  try {
    const reply = await fetcher(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(config.ONTOLOGY_SPLINK_TIMEOUT_MS),
    });
    if (reply.status === 400) throw new ActionError(400, 'The supplied sources cannot be reconciled');
    if (reply.status === 504) throw new ActionError(504, 'Reconciliation worker timed out');
    if (!reply.ok || !reply.body) throw new ActionError(502, 'Reconciliation worker returned an invalid response');
    const reader = reply.body.getReader();
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 12_000_000) {
          await reader.cancel();
          throw new ActionError(502, 'Reconciliation preview is too large');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const body = response.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (!body.success) throw new ActionError(502, 'Reconciliation worker returned an invalid response');
    return body.data;
  } catch (error) {
    if (error instanceof ActionError) throw error;
    if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) {
      throw new ActionError(504, 'Reconciliation worker timed out');
    }
    throw new ActionError(502, 'Reconciliation worker is unavailable');
  }
}
