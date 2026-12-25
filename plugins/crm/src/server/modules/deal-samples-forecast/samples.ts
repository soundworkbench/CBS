import type { AttachmentPolicy } from '../../../../../workbench-shell/src/shared/server-registry';
import { attachmentId } from '../../../../../workbench-shell/src/shared/attachments';
import { CrmDenied, type CrmActor } from '../../access';
import type { AccountStore } from '../../account-store';
import { dealScope } from '../../deal-store';
import { LeadError, oneOf, requiredId, requiredText, strictInput, versionOf, type Input } from '../../lead-input';
import { Binds, type Row, type Tx } from '../../lead-store';
import { isReadOnlyCrmRole } from '../../../shared/roles';
import type { Access } from './access';
import { loadConfig, localDate } from './config';

export const reportDomain = 'crm_deal_samples';
export const reportType = 'deal_report';
const invalid = () => new LeadError(400, 'INVALID_SAMPLE');
const conflict = () => new LeadError(409, 'VERSION_CONFLICT');

function date(input: Input, key: string) {
  const value = input[key];
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value) throw invalid();
  return value;
}

function status(row: Row, today: string) {
  if (row.returned_at) return 'returned';
  if (row.kind === 'loan' && String(row.due) < today) return 'overdue';
  return row.demo_date ? 'demonstrated' : 'loaned';
}

const columns = `*, to_char(loan_date,'YYYY-MM-DD') AS borrowed, to_char(expected_return_date,'YYYY-MM-DD') AS due,
  to_char(demo_date,'YYYY-MM-DD') AS demo`;
const iso = (value: unknown) => value ? new Date(String(value)).toISOString() : null;
function present(row: Row, today: string, masked = false) {
  return {
    id: String(row.id), dealId: String(row.deal_id), kind: row.kind, quantity: row.quantity,
    status: status(row, today), loanDate: row.borrowed, expectedReturnDate: row.due, demoDate: row.demo,
    returnedAt: iso(row.returned_at), demonstratedAt: iso(row.demonstrated_at), version: Number(row.version),
    ...(masked ? { model: '***' } : { model: row.model, assigneeId: String(row.assignee_id), reportId: row.report_id }),
  };
}

export function createSamples(store: AccountStore, access: Access, clock: () => Date) {
  const { run, transact, audit } = store;
  const attachmentPolicy: AttachmentPolicy = {
    async canAccess(ctx, record) {
      if (ctx.source !== 'session' || ctx.action === 'delete' || record.domain !== reportDomain ||
          record.entityType !== reportType || !/^[1-9]\d{0,18}$/.test(record.entityId) ||
          (record.id && record.visibility !== 'domain')) return false;
      try {
        const actor = await access.authorize(await access.member(ctx.userId, ctx.roles), true, ctx.transaction);
        await access.deal(actor, record.entityId, ctx.transaction, !!ctx.transaction);
        return true;
      } catch { return false; }
    },
  };

  // Bind only immutable, domain-visible shell records. The shell also verifies access
  // on every list, download and thumbnail request, including direct native requests.
  async function report(input: Input, dealId: string, tx: Tx) {
    const parsed = attachmentId.safeParse({ id: input.reportId });
    if (!parsed.success) throw invalid();
    const [file] = await run(`SELECT id FROM sw_attachments WHERE id=$1 AND domain=$2 AND entity_type=$3
      AND entity_id=$4 AND visibility='domain' AND deleted_at IS NULL FOR SHARE`,
    [parsed.data.id, reportDomain, reportType, dealId], tx);
    if (!file) throw new CrmDenied();
    return String(file.id);
  }

  async function list(actor: CrmActor, raw: unknown, mask = false) {
    const scoped = await access.authorize(actor);
    const dealId = requiredId(strictInput(raw, ['dealId']), 'dealId');
    await access.deal(scoped, dealId);
    const config = await loadConfig(store);
    const today = localDate(clock(), config.calendar);
    const binds = new Binds();
    const rows = await run('SELECT ' + columns + ' FROM crm_deal_samples WHERE deal_id IN (SELECT id FROM crm_deals WHERE id=' +
      binds.add(dealId) + '::bigint AND ' + dealScope(scoped, binds) + ') ORDER BY expected_return_date, id DESC', binds.values);
    const masked = mask || actor.impersonating || scoped.roles.every(isReadOnlyCrmRole);
    return { dealId, items: rows.map(row => present(row, today, masked)), kinds: config.kinds,
      statuses: config.statuses, configVersion: config.configVersion };
  }

  async function create(actor: CrmActor, raw: unknown) {
    const scoped = await access.authorize(actor, true);
    const input = strictInput(raw, ['kind','dealId','model','quantity','assigneeId','loanDate','expectedReturnDate','demoDate','reportId']);
    const kind = oneOf(input.kind, ['loan', 'demo'] as const);
    const dealId = requiredId(input, 'dealId');
    const model = requiredText(input, 'model');
    const assignee = requiredId(input, 'assigneeId');
    if (!Number.isInteger(input.quantity) || Number(input.quantity) < 1 || Number(input.quantity) > 2147483647) throw invalid();
    const loan = kind === 'loan' ? date(input, 'loanDate') : null;
    const due = kind === 'loan' ? date(input, 'expectedReturnDate') : null;
    const demo = kind === 'demo' || input.demoDate != null ? date(input, 'demoDate') : null;
    if (loan && due ? due < loan || (demo && demo < loan) : input.loanDate != null || input.expectedReturnDate != null) throw invalid();
    const recipient = await access.authorize(await access.member(assignee), true);
    return transact(async tx => {
      await access.deal(scoped, dealId, tx, true);
      await access.deal(recipient, dealId, tx);
      const now = clock();
      const today = localDate(now, (await loadConfig(store, tx)).calendar);
      const initial = status({ kind, due, demo_date: demo }, today);
      const reportId = input.reportId == null ? null : await report(input, dealId, tx);
      const [row] = await run(`INSERT INTO crm_deal_samples (deal_id,kind,model,quantity,assignee_id,loan_date,
        expected_return_date,demo_date,demonstrated_at,report_id,status,created_at,updated_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) RETURNING ` + columns,
      [dealId, kind, model, input.quantity, assignee, loan, due, demo, demo ? now.toISOString() : null,
        reportId, initial, now.toISOString()], tx);
      await audit(actor, { action: 'crm.sample.create', targetType: 'crm_deal', targetId: dealId,
        after: { sampleId: String(row.id), kind, status: initial } }, now, tx);
      return present(row, today);
    });
  }

  const extra = { demonstrate: ['demoDate'], reschedule: ['expectedReturnDate'], bind: ['reportId'], return: [] };
  async function change(actor: CrmActor, raw: unknown, op: keyof typeof extra) {
    const scoped = await access.authorize(actor, true);
    const input = strictInput(raw, ['dealId','sampleId','version', ...extra[op]]);
    const dealId = requiredId(input, 'dealId');
    const sampleId = requiredId(input, 'sampleId');
    const version = versionOf(input);
    return transact(async tx => {
      const deal = await access.deal(scoped, dealId, tx, true);
      const [current] = await run('SELECT ' + columns + ' FROM crm_deal_samples WHERE id=$1 AND deal_id=$2 FOR UPDATE',
        [sampleId, dealId], tx);
      if (!current) throw new CrmDenied();
      const now = clock();
      const today = localDate(now, (await loadConfig(store, tx)).calendar);
      const eventKey = 'crm:sample:' + sampleId + ':return';
      if (op !== 'bind' && current.kind !== 'loan') throw invalid();
      if (op === 'return' && current.returned_at && version === Number(current.version) - 1) {
        return { sample: present(current, today), eventKey, replayed: true };
      }
      if (version !== current.version) throw conflict();
      if (current.returned_at) throw new LeadError(409, 'SAMPLE_RETURNED');
      const next = { ...current };
      if (op === 'reschedule') {
        next.due = date(input, 'expectedReturnDate');
        if (String(next.due) < String(current.borrowed)) throw invalid();
      } else if (op === 'demonstrate') {
        next.demo = date(input, 'demoDate');
        if (String(next.demo) < String(current.borrowed)) throw invalid();
        next.demo_date = next.demo;
        next.demonstrated_at = now.toISOString();
      } else if (op === 'bind') next.report_id = await report(input, dealId, tx);
      else next.returned_at = now.toISOString();
      const [updated] = await run(`UPDATE crm_deal_samples SET status=$1, expected_return_date=$2,
        demo_date=$3, demonstrated_at=$4, returned_at=$5, report_id=$6, updated_at=$7,
        version=version+1, schedule_version=schedule_version+$8 WHERE id=$9 AND deal_id=$10 AND version=$11
        RETURNING ` + columns, [status(next, today), next.due, next.demo, next.demonstrated_at, next.returned_at,
        next.report_id, now.toISOString(), Number(op === 'reschedule' || op === 'return'), sampleId, dealId, version], tx);
      if (!updated) throw conflict();
      const returned = op === 'return';
      // The existing account and deal timelines both consume this one immutable deal event.
      await audit(actor, { action: returned ? 'crm.deal.sample_return' : 'crm.sample.' + op, targetType: 'crm_deal',
        targetId: dealId, before: { version, status: current.status }, after: { sampleId, status: updated.status,
          version: updated.version, ...(returned ? { eventKey, returnedAt: now.toISOString() } : {}) } }, now, tx);
      if (returned) await run('UPDATE crm_accounts SET last_follow_at=GREATEST(last_follow_at,$1::timestamptz) WHERE id=$2',
        [now.toISOString(), deal.account_id], tx);
      return { sample: present(updated, today), ...(returned ? { eventKey, replayed: false } : {}) };
    });
  }
  return { list, create, change, attachmentPolicy };
}
