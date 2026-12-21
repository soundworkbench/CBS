import type { Database } from '@nocobase/database';
import { requireCollection } from './ipd-error';

export const agentEvents = 'rd_ipd_agent_events';

type AgentEvent =
  | { event_type: 'deliverable_submitted'; payload_json: { deliverable_id: unknown; deliverable_name: unknown; lock_version: unknown } }
  | { event_type: 'gate_decided'; payload_json: { decision: string; status: string; lock_version: number } }
  | { event_type: 'ecn_submitted'; payload_json: { ecn_no: string } }
  | { event_type: 'draft_requested'; payload_json: { requested_by: string; deliverable_id?: unknown; deliverable_name?: string | null; note?: string | null } }
  | { event_type: 'review_requested'; payload_json: { requested_by: string; note?: string | null } };

export async function appendAgentEvent(db: Database, transaction: unknown, project_id: string, node_key: string,
  event: AgentEvent) {
  await requireCollection(db, agentEvents).model.create({
    project_id, node_key, ...event, created_at: new Date(), acked_at: null, ack_summary: null,
  }, { transaction });
}
