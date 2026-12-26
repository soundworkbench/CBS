import type { Plugin } from '@nocobase/server';
import { expect } from 'vitest';
import { createAccountStore } from '../../src/server/account-store';
import type { ActorReader } from '../../src/server/access';
import { createLeadStore } from '../../src/server/lead-store';
import { nativeWorkflow, reconcile, type Binding, type Delivery } from '../../src/server/modules/quotes/workflow';
import type { Row } from '../deal-fixture';
import { draft, key, publicOnly, special } from './quote-fixture';

// Implemented by the isolated integration host. Only its authenticated native manual task can decide.
// A notification receipt, elapsed timer or local repository fixture cannot complete this recording.
export interface NativeSession {
  host: Pick<Plugin, 'app' | 'db'>;
  isolatedTenant: true;
  transport: 'local-only';
  dealId: string;
  submitter: string;
  assignee: string;
  delegate: string;
  readActor: ActorReader;
  delivery: Delivery;
  clock(): Date;
  crmQuotes(action: string, body: Row): Promise<Row>;
  waitForAssignment(binding: Binding): Promise<void>;
  decideManualTask(binding: Binding, nodeId: string, delegate: string, decision: 'approve' | 'reject'): Promise<void>;
  sweep(): Promise<void>;
  capture(): Promise<{ notifications: Row[]; documents: Row[]; logs: string[]; externalDeliveries: number }>;
}

export async function recordNativeQuotes(session: NativeSession, scenario: typeof special[number]) {
  expect(session.isolatedTenant).toBe(true);
  expect(session.transport).toBe('local-only');
  expect(new Set([session.submitter, session.assignee, session.delegate]).size).toBe(3);
  const { db, app } = session.host;
  const workflow = nativeWorkflow(app, db);
  const { run } = createLeadStore(db);
  const call = async (action: string, input: Row) => {
    const response = await session.crmQuotes(action, input);
    publicOnly(response);
    return response;
  };
  const saved = await call('save', { ...draft, dealId: session.dealId, items: scenario.items });
  const { id } = saved;
  const read = () => call('get', { id });
  const stored = async () => {
    const rows = await run('SELECT * FROM crm_quotes WHERE id=$1', [id]);
    expect(rows).toHaveLength(1);
    return rows[0];
  };
  const history = () => run(`SELECT action,actor_user_id,after_json FROM sw_governance_audit_logs
    WHERE target_type='crm_quote' AND target_id=$1 AND status='ok' ORDER BY id`, [id]);
  const rejectRelease = async (row: Row) => {
    for (const action of ['send', 'export']) await expect(call(action, key(row))).rejects.toMatchObject({ status: 409 });
    expect((await session.capture()).documents).toEqual([]);
  };
  expect(saved).toMatchObject({ versionNo: 1, status: 'draft', requiresApproval: true });
  await rejectRelease(saved);
  let current = saved;
  let previous: { binding: Binding; pending: Row } | undefined;
  const instances = [];
  for (const decision of ['reject', 'approve'] as const) {
    const pending = await call('submit', key(current));
    expect(pending).toMatchObject({ status: 'pending', lockVersion: Number(current.lockVersion) + 1, versionNo: 1 });
    await rejectRelease(pending);
    const row = await stored();
    const binding = { workflowId: String(row.workflow_id), instanceId: String(row.instance_id) };
    expect(binding.instanceId).toMatch(/^[1-9]\d*$/);
    expect(binding.instanceId).not.toBe(previous?.binding.instanceId);
    await session.waitForAssignment(binding);
    const assignment = await workflow.inspect(binding);
    expect(assignment).toMatchObject({ approverId: session.assignee, context: {
      quoteId: id, quoteNo: saved.quoteNo, lockVersion: pending.lockVersion, versionNo: 1, policyVersion: row.policy_version,
      approvalLevel: 2, actorId: session.submitter,
    } });
    expect(assignment!.decision).toBeUndefined();
    await session.sweep();
    await session.sweep();
    const waiting = await stored();
    expect(waiting).toMatchObject({ status: 'pending', lock_version: pending.lockVersion, decision_node: null });
    expect(String(waiting.notified_node)).toBe(assignment!.nodeId);
    const noticeKey = ['crm-quote', binding.instanceId, assignment!.nodeId].join(':');
    expect((await session.capture()).notifications.filter(n => n.dedupeKey === noticeKey)).toHaveLength(1);
    const replay = (snapshot: Row) => reconcile(createAccountStore(db), session.readActor, workflow,
      session.delivery, snapshot, () => session.clock());
    const before = await history();
    if (previous) {
      expect((await workflow.inspect(previous.binding))?.decision).toBe('reject');
      await replay(previous.pending);
    }
    for (const field of ['lock_version', 'version_no', 'policy_version', 'approval_level']) {
      await replay({ ...waiting, [field]: Number(waiting[field]) + 1 });
    }
    expect(await stored()).toEqual(waiting);
    expect(await history()).toEqual(before);
    await session.decideManualTask(binding, assignment!.nodeId, session.delegate, decision);
    const receipt = await workflow.inspect(binding);
    expect(receipt).toMatchObject({ ...assignment, decision, decidedBy: session.delegate });
    await session.sweep();
    await session.sweep();
    await replay(waiting);
    current = await read();
    expect(current).toMatchObject({ status: decision === 'approve' ? 'approved' : 'draft', lockVersion: Number(pending.lockVersion) + 1 });
    expect(String((await stored()).decision_node)).toBe(assignment!.nodeId);
    const decisions = (await history()).filter(item => item.action === 'crm.quote.' + decision);
    expect(decisions.map(item => String(item.actor_user_id))).toEqual([session.delegate]);
    instances.push({ binding, receipt, result: current });
    previous = { binding, pending: waiting };
  }
  const exported = await call('export', key(current));
  expect(await call('send', key(current))).toMatchObject({ sent: true });
  const captured = await session.capture();
  expect(captured.documents).toEqual([exported]);
  expect(captured.externalDeliveries).toBe(0);
  const audit = await history();
  publicOnly([audit, captured, instances]);
  return { input: scenario, instances, audit, captured };
}
