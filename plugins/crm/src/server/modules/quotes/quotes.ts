import { randomBytes } from 'node:crypto';
import { isClosed } from '../../../shared/deal-domain';
import type { CrmActor } from '../../access';
import type { AccountStore } from '../../account-store';
import { createDealSettings } from '../../deal-settings';
import { createDealStore, type Deal } from '../../deal-store';
import { Binds, type Row, type Tx } from '../../lead-store';
import { allowed, expiry, fields, id, integer, iso, locked, log, masked, scope, state, statusOf, text, valid, type Store } from './common';
import { price } from './pricing';
import type { Workflow } from './workflow';

export function quoteView(row: Row, now: Date, actor: CrmActor) {
  const summary = { id: String(row.id), quoteNo: String(row.quote_no), versionNo: Number(row.version_no),
    status: statusOf(row, now), currency: row.currency, netTotal: row.net_total, grossTotal: row.gross_total,
    expiresAt: iso(row.expires_at) };
  if (masked(actor)) return summary;
  return { ...summary, lockVersion: Number(row.lock_version), dealId: String(row.deal_id),
    taxIncluded: row.tax_included, requiresApproval: Number(row.approval_level) > 0,
    approvalLevel: Number(row.approval_level), reason: row.reason };
}

export async function itemsOf(store: Store, actor: CrmActor, quote: Row, tx: Tx) {
  const b = new Binds();
  const rows = await store.run(`SELECT i.* FROM crm_quote_items i JOIN crm_quotes q ON i.quote_id=q.id
    WHERE q.id=${b.add(quote.id)} AND q.lock_version=${b.add(quote.lock_version)} AND ${scope('quote', actor, b)}
    ORDER BY i.line_no`, b.values, tx);
  state(rows.length, 'STALE');
  return rows.map(row => ({
    productCode: row.product_code, product: row.product_snapshot, spec: row.spec, qty: row.qty,
    unitPrice: row.unit_price, discount: row.discount, taxRate: row.tax_rate,
    subtotal: row.subtotal, net: row.net, gross: row.gross,
  }));
}

async function patch(store: Store, row: Row, changes: Row, tx: Tx) {
  const b = new Binds();
  const sets = Object.entries(changes).map(([column, value]) => column + '=' + b.add(value));
  const [updated] = await store.run(`UPDATE crm_quotes SET ${sets.join(',')},updated_at=now(),lock_version=lock_version+1
    WHERE id=${b.add(row.id)} AND lock_version=${b.add(row.lock_version)} AND status=${b.add(row.status)} RETURNING *`, b.values, tx);
  state(updated, 'STALE');
  return updated;
}

async function related(store: AccountStore, actor: CrmActor, key: string, tx: Tx, write: boolean) {
  const deal = await createDealStore(store).deal(actor, key, tx);
  const account = await store.account(actor, deal.accountId, write ? 'write' : 'read', tx);
  state(!account.mergedIntoId);
  if (write) state(!isClosed(deal.stage));
  return deal;
}

async function confirm(store: AccountStore, actor: CrmActor, deal: Deal, row: Row, now: Date, tx: Tx) {
  state(!isClosed(deal.stage) && statusOf(row, now) === 'approved');
  state(row.deal_version === deal.version, 'STALE');
  const settings = await createDealSettings((sql, bind) => store.run(sql, bind, tx)).deal();
  const updated = await createDealStore(store).updateDeal(deal, { amount: Number(row.deal_cents) }, settings, now, tx);
  await store.run(`UPDATE crm_quotes SET status='expired',lock_version=lock_version+1,updated_at=now()
    WHERE quote_no=$1 AND version_no<$2 AND status='approved'`, [row.quote_no, row.version_no], tx);
  // Both the account and the deal timeline consume this single immutable event.
  await store.audit(actor, { action: 'crm.deal.quote_approved', targetType: 'crm_deal', targetId: deal.id,
    after: { eventKey: ['quote', row.quote_no, row.version_no].join(':'), accountId: updated.accountId,
      quoteNo: row.quote_no, versionNo: row.version_no } }, now, tx);
}

export async function resolveApproval(store: AccountStore, actor: CrmActor, row: Row, nodeId: string,
  decision: 'approve' | 'reject', reason: string | null, now: Date, tx: Tx) {
  allowed(actor.id !== String(row.submitted_by) && actor.id !== String(row.created_by));
  const deal = await related(store, actor, String(row.deal_id), tx, decision === 'approve');
  allowed(actor.id !== deal.ownerId);
  const approved = decision === 'approve';
  const updated = await patch(store, row, { decision_node: nodeId,
    ...(approved ? { status: 'approved', approved_at: now.toISOString() }
      : { status: 'draft', reason: text(reason, 500) }) }, tx);
  if (approved) await confirm(store, actor, deal, updated, now, tx);
  await log(store, tx, actor.id, 'quote', decision, updated);
}

const draft = ['dealId', 'currency', 'taxIncluded', 'expiresAt', 'items'];
const existing = ['id', 'lockVersion'];
const quoteNumber = () => 'Q-' + randomBytes(10).toString('hex').toUpperCase();

export async function quoteAction(store: AccountStore, actor: CrmActor, action: string, raw: unknown,
  tx: Tx, clock: () => Date, workflow: Workflow, preflight = false) {
  valid(!preflight || action === 'send' || action === 'export');
  const drafting = action === 'save' || action === 'preview';
  const data = fields(raw, [...existing, ...(drafting ? draft : action === 'void' ? ['reason', 'confirmed'] : [])]);
  const creating = drafting && data.id === undefined;
  valid(creating === (data.lockVersion === undefined));
  const old = creating ? undefined : await locked(store, 'quote', actor, id(data.id), tx);
  if (old) state(integer(data.lockVersion) === old.lock_version, 'STALE');
  const now = clock();
  const status = old && statusOf(old, now);
  const finish = async (record: Row) => {
    await log(store, tx, actor.id, 'quote', action, record);
    return quoteView(record, now, actor);
  };

  if (old && action === 'void') {
    state(status === 'draft' || status === 'approved');
    valid(data.confirmed === undefined || data.confirmed === true);
    const reason = text(data.reason, 500);
    return finish(await patch(store, old, { status: 'void', reason }, tx));
  }
  if (old && (action === 'export' || action === 'send')) {
    state(status === 'approved' && old.approved_at);
    await related(store, actor, String(old.deal_id), tx, false);
    const items = await itemsOf(store, actor, old, tx);
    state(statusOf(old, clock()) === 'approved');
    const document = { id: String(old.id), quoteNo: old.quote_no, versionNo: old.version_no,
      lockVersion: old.lock_version, status, expiresAt: iso(old.expires_at), currency: old.currency,
      taxIncluded: old.tax_included, netTotal: old.net_total, grossTotal: old.gross_total, items };
    if (preflight) return { id: document.id, lockVersion: document.lockVersion, eligible: true };
    await log(store, tx, actor.id, 'quote', action, old);
    if (action === 'export') return document;
    await workflow.send({ document, actorId: actor.id, dealId: String(old.deal_id) }, tx);
    return { id: document.id, status, sent: true };
  }

  const revising = action === 'revise';
  state(creating || status === (revising ? 'approved' : 'draft'));
  const dealId = drafting ? id(data.dealId) : String(old!.deal_id);
  valid(!old || dealId === String(old.deal_id));
  const deal = await related(store, actor, dealId, tx, true);
  if (old && action === 'submit') state(old.deal_version === deal.version, 'STALE');
  let input = data;
  let versionNo = 1;
  if (old && !drafting) {
    if (revising) {
      const [latest] = await store.run(`SELECT max(version_no) AS version,
        bool_or(status IN ('draft','pending') AND expires_at>$2) AS active FROM crm_quotes WHERE quote_no=$1`,
      [old.quote_no, now.toISOString()], tx);
      state(!latest.active);
      versionNo = Number(latest.version) + 1;
    }
    const rows = await itemsOf(store, actor, old, tx);
    input = { currency: old.currency, taxIncluded: old.tax_included, expiresAt: iso(old.expires_at),
      items: rows.map(({ productCode, spec, qty, unitPrice, discount, taxRate }) =>
        ({ productCode, spec, qty, unitPrice, discount, taxRate })) };
  }
  const expiresAt = expiry(input.expiresAt, clock());
  const { preview, policyVersion, dealCents } = await price(store, actor, input, deal.productLine, tx);
  if (action === 'preview') return preview;
  const submit = action === 'submit';
  const next = submit ? (preview.requiresApproval ? 'pending' : 'approved') : 'draft';
  const binding = next === 'pending' ? await workflow.start({
    quoteId: String(old!.id), quoteNo: String(old!.quote_no), versionNo: Number(old!.version_no),
    actorId: actor.id, lockVersion: Number(old!.lock_version) + 1, policyVersion, approvalLevel: preview.approvalLevel,
  }, tx) : null;
  const header = {
    currency: preview.currency, tax_included: preview.taxIncluded, expires_at: expiresAt,
    net_total: preview.netTotal, gross_total: preview.grossTotal, approval_level: preview.approvalLevel,
    status: next, policy_version: policyVersion, reason: null, deal_version: deal.version, deal_cents: dealCents,
    instance_id: binding?.instanceId ?? null, workflow_id: binding?.workflowId ?? null,
    decision_node: null, notified_node: null, submitted_by: submit ? actor.id : null,
    approved_at: next === 'approved' ? now.toISOString() : null,
  };
  let saved: Row;
  if (!old || revising) {
    const values = { ...header, quote_no: old?.quote_no ?? quoteNumber(), version_no: versionNo,
      deal_id: deal.id, created_by: actor.id, product_line: deal.productLine };
    [saved] = await store.run(`INSERT INTO crm_quotes (${Object.keys(values).join(',')})
      VALUES (${Object.keys(values).map((_, i) => '$' + (i + 1)).join(',')})
      ON CONFLICT (quote_no,version_no) DO NOTHING RETURNING *`, Object.values(values), tx);
    state(saved, 'STALE');
    if (old) await patch(store, old, { status: 'approved' }, tx);
  } else {
    saved = await patch(store, old, header, tx);
    await store.run('DELETE FROM crm_quote_items WHERE quote_id=$1', [saved.id], tx);
  }
  for (const [index, item] of preview.items.entries()) {
    await store.run(`INSERT INTO crm_quote_items (quote_id,line_no,product_code,product_snapshot,spec,qty,unit_price,
      discount,tax_rate,subtotal,net,gross) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [saved.id, index + 1, item.productCode, JSON.stringify(item.product), item.spec, item.qty,
      item.unitPrice, item.discount, item.taxRate, item.subtotal, item.net, item.gross], tx);
  }
  if (next === 'approved') await confirm(store, actor, deal, saved, clock(), tx);
  return finish(saved);
}
