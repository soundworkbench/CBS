import { withHistory } from './work-item-history';
import { assignmentNotice } from './work-item-notifications';
import { optionGuard } from '../admin-config/runtime';
import { randomUUID } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  complaintKeys, complaintLines, complaintLink, isFollowUpName, maskCustomer, normalizeComplaintLine,
  type ComplaintFields, type ComplaintDetail, type ComplaintRule,
} from '../../shared/ipd-ops/complaints';
import { IPD_ISSUE_SEVERITIES, IPD_ISSUE_STATUSES } from '../../shared/ipd-ops/types';
import { queryCanonicalDbRoles } from '../access-control/auth-resolver';
import { WORKBENCH_WRITE_ALLOWED_ROLES } from '../auth-helpers';
import { markLinkedTestRunsRetestNeeded } from '../test-mgmt/hooks';
import { column } from './complaint-schema';
import { assertLinksClosed } from './entity-links';
import { IpdOpsServiceError, toPlain } from './errors';
import { assertValidIssueTransition, mapIssueRow, temporarilyClosed } from './issues-service';
import { assertZeroPiiWorkItemPayload } from './pii-check';

const id = z.number().int().positive().safe();
const member = z.string().regex(/^[1-9]\d{0,15}$/);
const external = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const text = z.string().trim().max(4000);
const day = z.union([z.literal(''), z.string().date()]);
const fieldsSchema = z.object({
  productLine: text.max(80).transform(normalizeComplaintLine).pipe(z.enum(complaintLines)),
  projectId: text.max(120).min(1), productCode: text.max(80),
  customerAlias: text.max(80).min(1), reportedOn: day, dueOn: day, severity: z.enum(IPD_ISSUE_SEVERITIES),
  status: z.enum(IPD_ISSUE_STATUSES), title: text.max(240).min(1), team: text, reproSteps: text,
  batch: text.max(120), quantity: z.string().regex(/^\d{0,9}$/), serialNumber: text.max(120),
  containment: text, rootCause: text, escapeCause: text, correctiveAction: text,
  implementation: text, validation: text, prevention: text, closure: text,
}).strict();
const custom = z.record(z.string().regex(/^[a-zA-Z][\w-]{0,47}$/)
  .refine(key => !(key in Object.prototype) && key !== 'prototype'), text.max(1000))
  .refine(v => Object.keys(v).length <= 40);
const payload = z.object({
  fields: fieldsSchema, customFields: custom, ownerUserId: member.optional(),
  collaborators: z.array(member).max(20).refine(ids => ids.length === new Set(ids).size),
}).strict();
const local = payload.extend({
  id: id.optional(), lockVersion: id.optional(), forceClose: z.boolean().optional(),
}).strict();
const inbound = payload.extend({
  fields: fieldsSchema.extend({
    rootCause: text.nullish(),
    status: z.union([z.enum(IPD_ISSUE_STATUSES), z.literal('暂时关闭')]),
  }).refine(f => f.rootCause != null || f.status === 'closed' || f.status === '暂时关闭'),
  tableKey: external, recordId: external, revision: id, ownerUserId: member,
  followUpNames: z.array(z.string().trim().refine(isFollowUpName)).max(21).nullish().transform(names => names ?? []),
  complaint_code: external.optional(),
}).strict().transform(data => {
  const { status, rootCause } = data.fields;
  return {
    ...data,
    fields: { ...data.fields, rootCause: rootCause ?? '', status: status === '暂时关闭' ? 'closed' as const : status },
    customFields: status === '暂时关闭' ? { ...data.customFields, sourceStatus: status } : data.customFields,
  };
});
const ack = z.object({ id, claimId: z.string().uuid(), tableKey: external, recordId: external, revision: id }).strict();
const rule = z.object({
  enabled: z.boolean(), dryRun: z.boolean(), hour: z.number().int().min(0).max(23),
  writeback: z.boolean(), version: z.number().int().nonnegative().safe(),
}).strict();
type Row = Record<string, any>;
type Editor = { userId: string; admin: boolean; writer: boolean; sync?: boolean };

function fail(message: string, status = 400): never {
  throw new IpdOpsServiceError(status === 409 ? 'VERSION_CONFLICT' : 'COMPLAINT_REJECTED', status, message);
}
function fieldsOf(row: Row): ComplaintFields {
  const fields = Object.fromEntries(complaintKeys.map(k => [k, String(row[column(k)] ?? '')])) as ComplaintFields;
  fields.productLine = normalizeComplaintLine(fields.productLine);
  return fields;
}
function flat(row: Row): Row {
  const data: Row = { ...fieldsOf(row), ownerUserId: row.owner_user_id, collaborators: row.collaborators ?? [] };
  for (const [key, value] of Object.entries(row.custom_fields ?? {})) data['custom.' + key] = value;
  return data;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameMembers = (a: string[], b: string[]) => same([...a].sort(), [...b].sort());
const dirty = (row: Row) => new Set<string>(row.local_edited_fields ?? []);

export class Complaints {
  constructor(private db: Database, private tx: unknown, private actor: Editor,
    private hostEnabled = process.env.RD_COMPLAINT_WRITEBACK_ENABLED === 'true') {
    if (!tx) fail('客诉操作需要数据库事务', 500);
  }

  private get model() {
    return this.db.getCollection('rd_ipd_issues')!.model;
  }

  private async sql(sql: string, bind: unknown[] = []): Promise<Row[]> {
    const [rows] = await this.db.sequelize.query(sql, { bind, transaction: this.tx });
    return rows;
  }

  private async audit(event: string, issueId: number | null, detail: Row) {
    await this.sql('INSERT INTO rd_complaint_audit(event,actor,issue_id,detail) VALUES($1,$2,$3,$4::jsonb)',
      [event, this.actor.userId, issueId, JSON.stringify(detail)]);
  }

  private async find(where: Row) {
    const row = await this.model.findOne({
      where: { source_type: 'customer_complaint', ...where }, transaction: this.tx, lock: true,
    });
    return row && toPlain(row);
  }

  private async byId(id: number): Promise<Row> {
    return (await this.find({ id })) || fail('未找到该投诉', 404);
  }

  private detail(row: Row, maskAlias = true): ComplaintDetail {
    const { admin, writer, userId } = this.actor;
    const fields = fieldsOf(row);
    if (maskAlias) fields.customerAlias = maskCustomer(fields.customerAlias);
    return {
      issue: mapIssueRow(row), fields, customFields: row.custom_fields ?? {},
      ownerUserId: row.owner_user_id ?? '', collaborators: row.collaborators ?? [], admin,
      canEdit: writer && row.source_system !== 'meegle' && (admin || userId === row.owner_user_id),
    };
  }

  async get(input: unknown) {
    return this.detail(await this.byId(z.object({ id }).strict().parse(input).id));
  }

  private async update(row: Row, patch: Row): Promise<Row> {
    const version = Number(row.lock_version);
    const changes = { ...patch, lock_version: version + 1 };
    const [count] = await this.model.update(changes, {
      where: { id: row.id, lock_version: version }, transaction: this.tx,
    });
    if (Number(count) !== 1) fail('记录已更新，请刷新后重试', 409);
    return { ...row, ...changes };
  }

  private async pendingCreate(remote: z.infer<typeof inbound>) {
    // An expired create is still retried from its original routing snapshot until confirmed.
    const rows = await this.sql(`SELECT 1 FROM rd_complaint_claims c
      JOIN rd_ipd_issues i ON i.id=c.issue_id
      WHERE i.deleted_at IS NULL AND c.payload->>'operation'='create' AND i.external_record_id IS NULL
        AND (c.payload->'fields'->>'productLine'=$1
          OR ($1='电声' AND c.payload->'fields'->>'productLine'='电声异响'))
        AND COALESCE(c.payload->>'tableKey', i.external_table_key, $2)=$2
      UNION ALL
      SELECT 1 FROM rd_ipd_issues
      WHERE deleted_at IS NULL AND source_type='customer_complaint' AND external_record_id IS NULL AND issue_code=$3
      LIMIT 1`, [remote.fields.productLine, remote.tableKey, remote.complaint_code ?? null]);
    return rows.length > 0;
  }

  async save(input: unknown, sync = false) {
    if (sync) this.requireSync();
    else if (!this.actor.writer) fail('无权保存投诉', 403);
    const data = sync ? inbound.parse(input) : local.parse(input);
    assertZeroPiiWorkItemPayload(data, '客户投诉');
    const remote = 'recordId' in data ? data : undefined;
    let prev: Row | undefined;
    if (remote) {
      // Confirm binds the key and deletes the claim atomically. Read the claim first
      // so a concurrent confirm cannot make both lookups miss.
      const pending = await this.pendingCreate(remote);
      prev = await this.find({ external_table_key: remote.tableKey, external_record_id: remote.recordId });
      if (!prev && pending) return { deferred: true };
      if (prev && Number(prev.external_revision) >= remote.revision) {
        const existingFollowUps = Array.isArray(prev.follow_up_names) ? prev.follow_up_names : [];
        if (Number(prev.external_revision) === remote.revision && existingFollowUps.length === 0 && remote.followUpNames.length > 0) {
          if (prev.source_system === 'meegle') fail('飞书项目记录只读', 409);
          const saved = await this.update(prev, { follow_up_names: remote.followUpNames });
          const issueId = Number(saved.id);
          await this.audit('inbound_backfill_follow_up_names', issueId, {
            changed: ['followUpNames'], version: saved.lock_version, revision: remote.revision,
          });
          return { id: issueId, stale: false };
        }
        return { id: Number(prev.id), stale: true };
      }
      if (prev && (await this.sql('SELECT issue_id FROM rd_complaint_claims WHERE issue_id=$1 AND expires_at>now()', [prev.id])).length) {
        fail('该记录存在未确认的写回，请先完成确认', 409);
      }
    } else if ('id' in data && data.id) {
      prev = await this.byId(data.id);
      if (!this.detail(prev).canEdit) fail('仅责任人或管理员可修改', 403);
      if (Number(prev.lock_version) !== data.lockVersion) fail('该投诉已更新，请重新打开', 409);
    } else if (('lockVersion' in data && data.lockVersion) || data.fields.status !== 'open') {
      fail('登记投诉须使用待处理状态');
    }
    if (!prev && !remote) (await optionGuard(this.db, 'issue_source', 'customer_complaint', this.tx))();
    if (prev?.source_system === 'meegle') fail('飞书项目记录只读', 409);

    const edited = dirty(prev ?? {});
    const before = flat(prev ?? {});
    const keep = (key: string) => remote && edited.has(key);
    const owner = keep('ownerUserId') ? before.ownerUserId : data.ownerUserId ?? prev?.owner_user_id ?? this.actor.userId;
    const collaborators: string[] = keep('collaborators') ? before.collaborators : data.collaborators;
    if (collaborators.includes(owner)) fail('协同人员不能重复包含责任人');
    for (const uid of [owner, ...collaborators]) {
      const { roles, verifiedFromDb } = await queryCanonicalDbRoles(this.db, uid);
      // Inbound sync owns complaints whose follow-up person has no workbench account; it may only name itself.
      const syncOwner = sync === true && this.actor.sync === true && uid === owner && uid === this.actor.userId
        && roles.includes('rd_meegle_sync');
      if (!verifiedFromDb || !(syncOwner || roles.some(r => (WORKBENCH_WRITE_ALLOWED_ROLES as readonly string[]).includes(r)))) {
        fail('请选择有效的工作台成员 ID');
      }
    }
    const extras: Record<string, string> = { ...data.customFields };
    for (const key of edited) {
      if (!remote || !key.startsWith('custom.')) continue;
      if (before[key] === undefined) delete extras[key.slice(7)];
      else extras[key.slice(7)] = before[key];
    }
    if (prev && !remote && prev.status !== data.fields.status && temporarilyClosed(prev)) {
      for (const key of ['sourceStatus', 'status', 'statusLabel', 'originalStatus']) {
        if (extras[key] === '暂时关闭' || extras[key] === 'temporarily_closed') delete extras[key];
      }
    }
    const next: Row = {
      owner_user_id: owner, owner_name: '成员 #' + owner, collaborators, custom_fields: custom.parse(extras),
    };
    for (const key of complaintKeys) next[column(key)] = keep(key) ? before[key] : data.fields[key];
    // A detail edit echoes the masked alias unless the editor supplies a replacement.
    if (prev && !remote && data.fields.customerAlias === maskCustomer(before.customerAlias)) {
      next.customer_alias = before.customerAlias;
    }
    const after = flat(next);
    assertZeroPiiWorkItemPayload({ fields: fieldsOf(next), customFields: extras, ownerUserId: owner, collaborators });
    if (prev && !remote) assertValidIssueTransition(prev.status, next.status);
    if (!remote && next.status === 'closed' && ['S0', 'S1'].includes(next.severity) && !next.root_cause) {
      fail('高危投诉关闭前必须填写根因');
    }
    if (prev && !remote && prev.status !== 'closed' && next.status === 'closed'
      && !('forceClose' in data && data.forceClose)) {
      await assertLinksClosed(this.db, 'issue', Number(prev.id), this.tx);
    }
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter(k => !prev || !same(before[k], after[k]));
    if (remote) {
      Object.assign(next, { external_table_key: remote.tableKey, external_record_id: remote.recordId,
        follow_up_names: remote.followUpNames, external_revision: String(remote.revision), synced_at: new Date() });
    } else {
      for (const key of changed) edited.add(key);
    }
    // Only a clean bound row can supply a baseline before its first post-upgrade sync.
    const baseline = remote?.collaborators ?? prev?.remote_collaborators ??
      (prev?.external_record_id && !dirty(prev).has('collaborators') ? before.collaborators : undefined);
    if (baseline) {
      next.remote_collaborators = baseline;
      if (sameMembers(collaborators, baseline)) edited.delete('collaborators');
    }
    next.local_edited_fields = [...edited].sort();
    const actor = { userId: this.actor.userId, name: remote ? '工作项同步' : '工作台成员' };
    const change = withHistory(prev ?? null, {
      ...next, source_type: 'customer_complaint', lock_version: Number(prev?.lock_version ?? 0) + 1,
    }, actor);
    const saved = prev ? await this.update(prev, change) : toPlain(await this.model.create({
      ...change, created_by_user_id: remote ? null : this.actor.userId, issue_code: 'CC-' + randomUUID(), source_system: 'native',
    }, { transaction: this.tx }));
    if (!remote) assignmentNotice(this.db, this.tx, 'issue', prev ?? null, saved, actor);
    const issueId = Number(saved.id);
    const clearedLease = Boolean(prev && remote && (await this.sql(
      'DELETE FROM rd_complaint_claims WHERE issue_id=$1 AND expires_at<=now() RETURNING issue_id', [issueId],
    )).length);
    if (prev && prev.status !== 'closed' && next.status === 'closed') {
      await markLinkedTestRunsRetestNeeded(this.db, issueId, this.tx);
    }
    await this.audit(remote ? 'inbound' : prev ? 'update' : 'create', issueId,
      { changed, version: saved.lock_version, revision: remote?.revision, ...(clearedLease ? { clearedLease } : {}) });
    return remote ? { id: issueId, stale: false } : this.detail(saved, !!prev);
  }

  private requireAdmin() {
    if (!this.actor.admin) fail('仅管理员可操作', 403);
  }

  private requireSync() {
    if (!(this.actor.admin || this.actor.sync)) fail('无权同步投诉', 403);
  }

  async policy(): Promise<ComplaintRule> {
    this.requireSync();
    return this.loadPolicy();
  }

  private async loadPolicy(): Promise<ComplaintRule> {
    const [row] = await this.sql('SELECT enabled,dry_run AS "dryRun",hour,version,writeback FROM rd_complaint_policy WHERE id=1 FOR UPDATE');
    return rule.parse(row);
  }

  async configure(input: unknown) {
    this.requireAdmin();
    const r = rule.parse(input);
    const rows = await this.sql(`UPDATE rd_complaint_policy SET enabled=$1,dry_run=$2,hour=$3,
      writeback=$4,version=version+1 WHERE id=1 AND version=$5 RETURNING version`,
      [r.enabled, r.dryRun, r.hour, r.writeback, r.version]);
    if (!rows.length) fail('规则已更新，请重新打开', 409);
    await this.audit('configure', null, r);
    return this.policy();
  }

  async scan(input: unknown, now = new Date()) {
    const { dryRun } = z.object({ dryRun: z.boolean().default(true) }).strict().parse(input);
    const config = await this.policy();
    const preview = dryRun || config.dryRun || !config.enabled;
    const beijing = new Date(now.getTime() + 8 * 3600000);
    if (!preview) {
      if ([0, 6].includes(beijing.getUTCDay())) return { dryRun: false, skippedWeekend: true, cards: [] };
      const day = beijing.toISOString();
      const reminderTime = String(config.hour).padStart(2, '0') + ':30';
      if (day.slice(11, 16) < reminderTime) return { dryRun: false, cards: [] };
      const due = await this.sql(`UPDATE rd_complaint_policy SET last_day=$1::date WHERE id=1
        AND (last_day IS NULL OR last_day<$1::date) RETURNING id`, [day.slice(0, 10)]);
      if (!due.length) return { dryRun: false, cards: [] };
    }
    const rows = await this.model.findAll({
      where: { source_type: 'customer_complaint', source_system: 'native' }, transaction: this.tx, order: [['id', 'DESC']],
      attributes: ['id', 'severity', 'status', 'custom_fields', 'owner_user_id', 'customer_alias', 'collaborators'],
    });
    const cards = rows.map(toPlain).filter(row => row.status !== 'closed' && !temporarilyClosed(row)).map(row => ({
      id: Number(row.id), customer: maskCustomer(row.customer_alias), severity: row.severity,
      href: complaintLink(Number(row.id)), ownerUserId: row.owner_user_id ?? '', collaborators: row.collaborators ?? [],
    }));
    await this.audit(preview ? 'preview' : 'scan', null, { count: cards.length });
    return { dryRun: preview, cards };
  }

  private async gate() {
    if (!(await this.loadPolicy()).writeback || !this.hostEnabled) {
      fail('客诉写回开关未同时启用', 409);
    }
  }

  async dequeue(input: unknown) {
    this.requireSync();
    const { limit } = z.object({ limit: id.max(50).default(10) }).strict().parse(input);
    await this.gate();
    const rows = await this.sql(`SELECT i.*, c.payload AS leased FROM rd_ipd_issues i
      LEFT JOIN rd_complaint_claims c ON c.issue_id=i.id
      WHERE i.deleted_at IS NULL AND i.source_type='customer_complaint' AND i.source_system='native'
        AND jsonb_array_length(i.local_edited_fields)>0 AND (c.expires_at IS NULL OR c.expires_at<=now())
      ORDER BY i.id LIMIT $1 FOR UPDATE OF i SKIP LOCKED`, [limit]);
    const items = [];
    for (const row of rows) {
      const issueId = Number(row.id);
      const claimId = randomUUID();
      const baseRevision = Number(row.external_revision ?? 0);
      const reusable = row.leased && Number(row.leased.baseRevision ?? 0) === baseRevision ? row.leased : null;
      const snapshot = reusable ?? {
        id: issueId, operation: row.external_record_id ? 'update' : 'create',
        idempotencyKey: 'complaint-' + issueId + '-' + row.lock_version,
        tableKey: row.external_table_key ?? null, recordId: row.external_record_id ?? null,
        baseRevision, changed: [...dirty(row)],
        ...payload.parse({ fields: fieldsOf(row), customFields: row.custom_fields ?? {},
          collaborators: row.collaborators ?? [], ownerUserId: row.owner_user_id }),
      };
      assertZeroPiiWorkItemPayload(snapshot.fields);
      assertZeroPiiWorkItemPayload(snapshot.customFields);
      await this.sql(`INSERT INTO rd_complaint_claims(issue_id,claim_id,expires_at,payload,worker)
        VALUES($1,$2,now()+interval '5 minutes',$3::jsonb,$4)
        ON CONFLICT(issue_id) DO UPDATE SET claim_id=excluded.claim_id,expires_at=excluded.expires_at,payload=excluded.payload,worker=excluded.worker`,
        [issueId, claimId, JSON.stringify(snapshot), this.actor.userId]);
      await this.audit('claim', issueId, { idempotencyKey: snapshot.idempotencyKey });
      items.push({ ...snapshot, claimId });
    }
    return { items };
  }

  async confirm(input: unknown) {
    this.requireSync();
    const data = ack.parse(input);
    await this.gate();
    const row = await this.byId(data.id);
    const [claim] = await this.sql(`SELECT payload FROM rd_complaint_claims WHERE issue_id=$1 AND claim_id=$2
      AND worker=$3 AND expires_at>now() FOR UPDATE`, [data.id, data.claimId, this.actor.userId]);
    if (!claim || data.revision <= Number(row.external_revision ?? 0) ||
        (row.external_record_id && (row.external_record_id !== data.recordId || row.external_table_key !== data.tableKey))) {
      fail('写回凭证过期或外部记录不匹配', 409);
    }
    const snapshot = claim.payload;
    const current = flat(row);
    const edited = dirty(row);
    for (const key of snapshot.changed) {
      const value = key.startsWith('custom.') ? snapshot.customFields[key.slice(7)] :
        key in snapshot.fields ? snapshot.fields[key] : snapshot[key];
      if (key === 'collaborators') {
        // A local revert may race a worker that already wrote the leased membership.
        if (sameMembers(current.collaborators, snapshot.collaborators)) edited.delete(key);
        else edited.add(key);
      } else if (same(current[key], value)) edited.delete(key);
    }
    await this.update(row, {
      ...(snapshot.changed.includes('collaborators') && { remote_collaborators: snapshot.collaborators }),
      local_edited_fields: [...edited], external_record_id: data.recordId, external_table_key: data.tableKey,
      external_revision: String(data.revision), synced_at: new Date(),
    });
    await this.sql('DELETE FROM rd_complaint_claims WHERE issue_id=$1', [data.id]);
    await this.audit('confirm', data.id, { idempotencyKey: snapshot.idempotencyKey, revision: data.revision });
    return { ok: true, pending: edited.size > 0 };
  }
}
