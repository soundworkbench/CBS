import type { Database } from '@nocobase/database';
import type { Plugin } from '@nocobase/server';
import type { ActorReader } from '../../access';
import type { AccountStore } from '../../account-store';
import { LeadError } from '../../lead-input';
import type { Row, Tx } from '../../lead-store';
import { allowed, id, locked, permissions, state, statusOf, text } from './common';
import type { Notify } from './channel';
import { resolveApproval } from './quotes';

export interface Submission {
  quoteId: string; quoteNo: string; versionNo: number; lockVersion: number; policyVersion: number;
  actorId: string; approvalLevel: number;
}
export interface Binding { workflowId: string; instanceId: string }
export interface Workflow {
  start(context: Submission, tx: Tx): Promise<Binding>;
  send(context: Row, tx: Tx): Promise<void>;
  inspect(binding: Binding): Promise<{
    context: Submission; nodeId: string; approverId: string;
    decision?: 'approve' | 'reject'; reason?: string; decidedBy?: string;
  } | null>;
}

interface Engine {
  trigger(flow: unknown, context: object, options: { transaction: Tx; force: boolean }): Promise<{
    execution?: { id: unknown; status: number };
  } | undefined>;
}
const unavailable = () => new LeadError(503, 'WORKFLOW_UNAVAILABLE');

// Only native executions and their configured result nodes are trusted. There
// is deliberately no HTTP action for posting a quote approval or callback.
export function nativeWorkflow(app: Plugin['app'], db: Database): Workflow {
  const host = app as { pm?: { get(name: string): Engine | undefined } };
  async function trigger(key: string, context: object, tx: Tx) {
    const engine = host.pm?.get('workflow');
    if (!engine) throw unavailable();
    const flow = await db.getRepository('workflows').findOne({
      filter: { key, enabled: true }, transaction: tx,
    }) as { id: unknown; sync?: boolean } | null;
    if (!flow || (key === 'crm-quote-send' && !flow.sync)) throw unavailable();
    const processor = await engine.trigger(flow, context, { transaction: tx, force: true });
    const execution = processor?.execution;
    if (!execution || Number(execution.status) < 0) throw unavailable();
    return { workflowId: id(flow.id), instanceId: id(execution.id), status: execution.status };
  }
  return {
    start: (context, tx) => trigger('crm-quote-approval-' + context.approvalLevel, context, tx),
    async send(context, tx) {
      const execution = await trigger('crm-quote-send', context, tx);
      if (execution.status !== 1) throw unavailable();
    },
    async inspect({ instanceId, workflowId }) {
      const execution = await db.getRepository('executions').findOne({
        filter: { id: instanceId, workflowId }, raw: true,
      }) as Row | null;
      if (!execution || String(execution.id) !== instanceId || String(execution.workflowId) !== workflowId) return null;
      const context = execution.context as Submission;
      const jobs = await db.getRepository('jobs').find({
        filter: { executionId: instanceId, status: 1 }, appends: ['node'], sort: ['-id'],
      });
      // The assignment node supplies the original assignee. The final node
      // supplies the authenticated reviewer from the native manual task.
      const result = (name: string) => jobs.find(job => String(job.executionId) === instanceId &&
        (job.node as Row | undefined)?.title === name);
      const assignment = result('crm-quote-assignment');
      if (!assignment) return null;
      const nodeId = id(assignment.nodeId);
      const approverId = id((assignment.result as Row).approverId);
      if (execution.status == null || execution.status === 0) return { context, nodeId, approverId };
      const final = result('crm-quote-decision')?.result as Row | undefined;
      if (execution.status !== 1 || !final || (final.decision !== 'approve' && final.decision !== 'reject')) return null;
      return { context, nodeId, approverId, decision: final.decision, decidedBy: id(final.decidedBy),
        reason: final.decision === 'reject' ? text(final.reason, 500) : undefined };
    },
  };
}

export interface Delivery {
  notify: Notify;
  effective: (assignee: string) => Promise<string>;
}
export async function reconcile(store: AccountStore, read: ActorReader, workflow: Workflow, delivery: Delivery,
  pending: Row, clock: () => Date) {
  const binding = { workflowId: id(pending.workflow_id), instanceId: id(pending.instance_id) };
  const result = await workflow.inspect(binding);
  if (!result) return;
  const { context, decision, nodeId, approverId } = result;
  if (context.quoteId !== String(pending.id) || context.lockVersion !== pending.lock_version ||
    context.versionNo !== pending.version_no || context.policyVersion !== pending.policy_version ||
    context.actorId !== String(pending.submitted_by) || context.quoteNo !== pending.quote_no ||
    context.approvalLevel !== pending.approval_level) return;
  if (!decision && String(pending.notified_node) === nodeId) return;
  const recipient = await delivery.effective(approverId);
  if (decision) allowed(recipient === result.decidedBy);
  const reviewer = await read(recipient);
  const applicant = await read(context.actorId);
  const notify = await store.transact(async tx => {
    const actor = (await permissions(store, reviewer, 'quote', tx)).require('approve');
    const submitter = (await permissions(store, applicant, 'quote', tx)).require('submit');
    const row = await locked(store, 'quote', actor, context.quoteId, tx);
    if (statusOf(row, clock()) !== 'pending' || row.lock_version !== context.lockVersion ||
      String(row.instance_id) !== binding.instanceId || String(row.workflow_id) !== binding.workflowId ||
      row.policy_version !== context.policyVersion || row.version_no !== context.versionNo) return false;
    await locked(store, 'quote', submitter, context.quoteId, tx);
    allowed(actor.id !== applicant.id && actor.id !== String(row.created_by));
    if (!decision) return String(row.notified_node) !== nodeId;
    await resolveApproval(store, actor, row, nodeId, decision, result.reason ?? null, clock(), tx);
    return false;
  });
  if (!notify) return;
  const receipt = await delivery.notify({ domain: 'crm', channel: 'feishu', eventType: 'approval_request',
    recipientUserId: approverId, objectId: 'quote-' + context.quoteId, title: '报价待审批', actionUrl: '/crm/quotes',
    dedupeKey: ['crm-quote', binding.instanceId, nodeId].join(':') }) as { status?: string } | undefined;
  state(receipt?.status !== 'failed' && receipt?.status !== 'suppressed');
  await store.run(`UPDATE crm_quotes SET notified_node=$3 WHERE id=$1 AND instance_id=$2 AND status='pending'`,
    [context.quoteId, binding.instanceId, nodeId]);
}
