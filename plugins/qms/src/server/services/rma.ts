import { isDeepStrictEqual } from 'node:util';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  QMS_RMA_BLAME, QMS_RMA_CHANNELS, QMS_RMA_SEVERITIES, QMS_RMA_STATUSES, QMS_RMA_TARGETS,
  type QmsRmaCase, type QmsRmaExternalReport, type QmsRmaSyncEvent,
} from '../../shared/rma';
import { rmaSlaHours } from '../../shared/runtimeSettings';
import { QmsAccessError, redactPiiText, type TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { readRmaSla } from '../platform-settings';
import { insertTimestamps } from '../timestamps';
import { lookupPartPlmContext, type PlmBridge } from '../plm-bridge';
import { createLinkedCapa } from '../plm-bridge/issues';
import { issueDecisionProof } from './decisionProof';
import { audit, checkVersion, code, invalid, newCode, parse, positiveId, record, text, type Params } from './inspectionDb';

const severity = z.enum(QMS_RMA_SEVERITIES);
const blameCategory = z.enum(QMS_RMA_BLAME);
const status = z.enum(QMS_RMA_STATUSES);
const requiredText = (max: number) => text(max).pipe(z.string().min(1));
const safeLabel = (max: number) => requiredText(max).refine(s => !/[/\\]|[.]{2}|%[a-f\d]{2}/i.test(s.normalize('NFKC')));
const preview = /^data:(image\/(?:png|jpeg|webp|gif)|application\/pdf|audio\/(?:wav|x-wav)|text\/csv);base64,([A-Za-z0-9+/]+={0,2})$/;
const evidence = z.array(z.object({
  id: code(80).regex(/^[\w-]+$/), kind: z.enum(['image', 'waveform', 'pdf']),
  title: safeLabel(200), caption: text(500).refine(s => !/[.]{2}[/\\]|%2e/i.test(s)).optional(),
  previewDataUrl: z.string().max(200 * 1024).optional(),
  locked: z.boolean().optional(), capturedAt: z.string().datetime({ offset: true }),
}).strict().refine(({ kind, previewDataUrl: url }) => {
  if (url === undefined) return true;
  if (url.length > 200 * 1024) return false;
  const match = preview.exec(url);
  if (!match || Buffer.from(match[2], 'base64').toString('base64') !== match[2]) return false;
  if (kind === 'pdf') return match[1] === 'application/pdf';
  return match[1].startsWith('image/') || (kind === 'waveform' && match[1] !== 'application/pdf');
})).max(10).refine(items => new Set(items.map(i => i.id)).size === items.length);

const registration = z.object({
  title: requiredText(200), sourceChannel: z.enum(QMS_RMA_CHANNELS), severity,
  serialNo: text(100).default(''), partCode: code(80), partName: text(200).default(''), lotNo: text(100).default(''),
  customerRef: z.string().trim().max(80).regex(/^[A-Za-z0-9_-]*$/).refine(s => !/\d{7}/.test(s.replace(/[-_]/g, ''))).default(''),
  exProof: z.boolean().default(false), internalMemo: text(4000).default(''), teardownNotes: text(4000).default(''),
  blameCategory: blameCategory.default('pending'), evidenceMediaJson: evidence.default([]),
  linkedPlmIssueCode: code(80).optional(),
});
const teardown = z.object({
  rowVersion: positiveId, status: status.optional(), exProof: z.boolean().optional(), blameCategory: blameCategory.optional(),
  evidenceMediaJson: evidence.optional(), teardownNotes: text(4000).optional(), internalMemo: text(4000).optional(),
});

export async function listRmaCases(db: Database, query: Params) {
  const page = parse(positiveId.pipe(z.number().max(1_000_000)), query.page ?? 1);
  const pageSize = Math.min(100, parse(positiveId, query.pageSize ?? query.limit ?? 50));
  const filters = [query.severity ? parse(severity, query.severity) : null, query.status ? parse(status, query.status) : null,
    query.blameCategory ? parse(blameCategory, query.blameCategory) : null,
    parse(z.string().trim().max(100), query.keyword ?? query.search ?? query.q ?? '')];
  const from = `FROM qms_rma_cases WHERE ($1::text IS NULL OR severity=$1) AND ($2::text IS NULL OR status=$2)
    AND ($3::text IS NULL OR blame_category=$3)
    AND strpos(lower(concat_ws(' ',rma_code,title,serial_no,part_code,part_name,lot_no,customer_ref)),lower($4))>0`;
  const [count] = await execSql(db, 'SELECT count(*) AS total ' + from, filters);
  const rows = await execSql(db, 'SELECT * ' + from + ' ORDER BY id DESC LIMIT $5 OFFSET $6',
    [...filters, pageSize, (page - 1) * pageSize]);
  return { items: rows.map(row => record<QmsRmaCase>(row)), total: Number(count.total), page, pageSize };
}

async function findCase(db: Database, input: Params, lock = false, tx?: unknown) {
  const id = input.id ?? input.rmaId;
  const [row] = await execSql(db, 'SELECT * FROM qms_rma_cases WHERE ' +
    (id === undefined ? 'rma_code=$1' : 'id=$1') + (lock ? ' FOR UPDATE' : ''),
  [id === undefined ? parse(code(), input.rmaCode) : parse(positiveId, id)], tx);
  return record<QmsRmaCase>(row);
}

export async function getRmaCase(db: Database, input: Params) {
  const item = await findCase(db, input);
  const rows = await execSql(db, 'SELECT * FROM qms_rma_sync_events WHERE rma_id=$1 ORDER BY id', [item.id]);
  return { item, syncEvents: rows.map(row => record<QmsRmaSyncEvent>(row)) };
}

async function event(db: Database, tx: unknown, actor: TrustedQmsActor, item: QmsRmaCase,
  eventType: keyof typeof QMS_RMA_TARGETS, summary: string, payload: Params) {
  const timestamps = await insertTimestamps(db, 'qms_rma_sync_events', tx, 'created_at');
  const [row] = await execSql(db, `INSERT INTO qms_rma_sync_events
    (rma_id,rma_code,event_type,target_system,summary,payload_json,actor_name,created_at${timestamps.columns})
    VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,NOW()${timestamps.values}) RETURNING *`,
  [item.id, item.rmaCode, eventType, QMS_RMA_TARGETS[eventType], summary, JSON.stringify(payload), actor.displayName], tx);
  await audit(db, tx, actor, 'qms_rma_cases', item.rmaCode, eventType, { eventId: Number(row.id), status: item.status });
  return record<QmsRmaSyncEvent>(row);
}

export async function createRmaCase(db: Database, actor: TrustedQmsActor, raw: Params, bridge?: PlmBridge) {
  const input = parse(registration, raw);
  const profile = bridge ? await lookupPartPlmContext(bridge, input.partCode).catch(error => {
    if (error instanceof QmsAccessError && error.status < 500 && error.status !== 404) throw error;
    return undefined;
  }) : undefined;
  const { value: sla, configVersion } = await readRmaSla(db);
  const hours = rmaSlaHours(sla, input.severity);
  const now = new Date();
  const due = new Date(now.getTime() + hours * 3600_000);
  const locked = profile?.exProof === true;
  return withQmsTransaction(db, async tx => {
    const timestamps = await insertTimestamps(db, 'qms_rma_cases', tx, 'created_at', 'updated_at');
    const [row] = await execSql(db, `INSERT INTO qms_rma_cases
      (rma_code,title,source_channel,severity,sla_hours,sla_due_at,serial_no,part_code,part_name,lot_no,
       affected_products_json,ex_proof,plm_ex_locked,customer_ref,blame_category,status,teardown_notes,internal_memo,
       evidence_media_json,linked_plm_issue_code,owner_name,created_by,created_at,updated_at${timestamps.columns})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,'open',$16,$17,$18::jsonb,$19,$20,$20,$21,$21${timestamps.values})
      RETURNING *`, [newCode('RMA-' + now.getUTCFullYear()), input.title, input.sourceChannel, input.severity,
      hours, due.toISOString(), input.serialNo, input.partCode, input.partName, input.lotNo,
      JSON.stringify(profile?.affectedProducts ?? []), locked || input.exProof || input.severity === 'ex_safety', locked,
      input.customerRef, input.blameCategory, input.teardownNotes, input.internalMemo, JSON.stringify(input.evidenceMediaJson),
      input.linkedPlmIssueCode ?? null, actor.displayName, now.toISOString()], tx);
    const item = record<QmsRmaCase>(row);
    await audit(db, tx, actor, 'qms_rma_cases', item.rmaCode, '登记客退', {
      severity: item.severity, slaHours: hours, configVersion, exProof: item.exProof, profileAvailable: !!profile,
    });
    if (item.linkedPlmIssueCode) {
      await event(db, tx, actor, item, 'escalate_plm_issue', '关联研发问题', { issueCode: item.linkedPlmIssueCode });
    }
    return item;
  });
}

function editable(item: QmsRmaCase, raw: Params) {
  if (raw.rowVersion !== undefined) checkVersion(item.rowVersion, parse(positiveId, raw.rowVersion));
  if (item.closedAt) throw new QmsAccessError('ALREADY_CLOSED', 409, '已结案的客退单禁止修改');
}

export async function updateRmaTeardown(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(teardown, raw);
  return withQmsTransaction(db, async tx => {
    const before = await findCase(db, raw, true, tx);
    editable(before, input);
    if (before.exProof && input.exProof === false) invalid('防爆标记不可降级');
    const media = input.evidenceMediaJson ?? before.evidenceMediaJson;
    if (before.evidenceMediaJson.some(old => old.locked && !media.some(next => isDeepStrictEqual(old, next)))) {
      invalid('已锁定证据不可修改或移除');
    }
    const next = input.status ?? before.status;
    if (next === 'capa_linked' && !before.linkedCapaId) invalid('请先转入 CAPA');
    if (next === 'report_ready' && !before.proofId) invalid('请先签发报告');
    if (before.proofId && (next !== 'closed' && next !== 'report_ready' ||
      input.blameCategory && input.blameCategory !== before.blameCategory)) invalid('签发后不可变更报告归责或回退状态');
    const [row] = await execSql(db, `UPDATE qms_rma_cases SET teardown_notes=$2,internal_memo=$3,
      blame_category=$4,evidence_media_json=$5::jsonb,status=$6,ex_proof=$7,updated_at=NOW(),
      closed_at=CASE WHEN $6::varchar='closed' THEN NOW() END,row_version=row_version+1 WHERE id=$1 RETURNING *`,
    [before.id, input.teardownNotes ?? before.teardownNotes, input.internalMemo ?? before.internalMemo,
      input.blameCategory ?? before.blameCategory, JSON.stringify(media), next, before.exProof || !!input.exProof], tx);
    const item = record<QmsRmaCase>(row);
    await audit(db, tx, actor, 'qms_rma_cases', item.rmaCode, '更新拆检归责',
      { status: next, blameCategory: item.blameCategory, rowVersion: item.rowVersion }, { rowVersion: before.rowVersion });
    return item;
  });
}

export async function escalateRmaToCapa(db: Database, actor: TrustedQmsActor, raw: Params) {
  return withQmsTransaction(db, async tx => {
    const before = await findCase(db, raw, true, tx);
    if (before.linkedCapaId) throw new QmsAccessError('ALREADY_ESCALATED', 409, '客退已转入 CAPA');
    editable(before, raw);
    const capa = await createLinkedCapa(db, tx, actor, {
      title: (before.rmaCode + ' ' + before.title).slice(0, 200), mode: 'standard_8d',
      partCode: before.partCode, lotNo: before.lotNo, serialNo: before.serialNo, exProof: before.exProof,
      occurrenceCause: before.teardownNotes, issueCode: before.linkedPlmIssueCode,
    });
    if (!capa) throw new QmsAccessError('ALREADY_ESCALATED', 409, '该研发问题已转入 CAPA');
    const [row] = await execSql(db, `UPDATE qms_rma_cases SET linked_capa_id=$2,linked_capa_code=$3,
      status=CASE WHEN proof_id IS NULL THEN 'capa_linked' ELSE status END,updated_at=NOW(),row_version=row_version+1
      WHERE id=$1 RETURNING *`, [before.id, capa.id, capa.capaCode], tx);
    const item = record<QmsRmaCase>(row);
    await event(db, tx, actor, item, 'escalate_capa', '转入纠正预防措施', { capaId: capa.id, capaCode: capa.capaCode });
    return { item, capa };
  });
}

export async function recordRmaStatusSync(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(z.object({
    summary: requiredText(500), replacementProgress: text(500).optional(), node: text(100).optional(),
  }), raw);
  return withQmsTransaction(db, async tx => {
    const item = await findCase(db, raw, true, tx);
    return event(db, tx, actor, item, 'status_sync', input.summary,
      { status: item.status, replacementProgress: input.replacementProgress, node: input.node });
  });
}

// Only explicitly customer-facing statements may enter the report or its proof snapshot.
function publicText(value: string) {
  const clean = redactPiiText(value.normalize('NFKC')).replace(/\+?\d(?:[\s().-]*\d){9,}/g, '[已脱敏号码]');
  if (/@|内部(?:成本|备注)|供应商底价|internal[\s_]*(?:memo|cost)|supplier[\s_]*(?:floor|price)/i.test(clean)) {
    invalid('客户报告不得包含内部信息或联系方式');
  }
  return clean;
}

export async function generateRmaExternalReport(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(z.object({ rootCauseSummary: requiredText(2000), preventiveAction: requiredText(2000) }), raw);
  return withQmsTransaction(db, async tx => {
    const item = await findCase(db, raw, true, tx);
    editable(item, raw);
    const report: QmsRmaExternalReport = {
      rmaCode: item.rmaCode, partName: publicText(item.partName), serialNo: publicText(item.serialNo),
      blameCategory: item.blameCategory, rootCauseSummary: publicText(input.rootCauseSummary),
      preventiveAction: publicText(input.preventiveAction), issuedAt: new Date().toISOString(),
    };
    const [capa] = item.linkedCapaId ? await execSql(db, 'SELECT status FROM qms_capa WHERE id=$1',
      [item.linkedCapaId], tx) : [];
    const capaClosed = capa?.status === 'closed';
    const proof = await issueDecisionProof(db, tx, actor, {
      decisionType: 'rma_external_report', subjectType: 'qms_rma_cases', subjectId: item.id, subjectCode: item.rmaCode,
      trustLevel: capaClosed || item.plmExLocked ? 'constitutional_proven' : 'certified_rule', verdict: 'pass',
      inputSnapshotJson: { ...report }, checksJson: { capaClosed, exVerified: item.plmExLocked },
    });
    await execSql(db, `UPDATE qms_rma_cases SET external_report_json=$2::jsonb,proof_id=$3,proof_code=$4,
      status='report_ready',updated_at=NOW(),row_version=row_version+1 WHERE id=$1`,
    [item.id, JSON.stringify(report), proof.id, proof.proofCode], tx);
    await event(db, tx, actor, { ...item, status: 'report_ready' }, 'external_report_issued', '签发客户报告',
      { proofCode: proof.proofCode });
    return { report, proofId: proof.id, proofCode: proof.proofCode };
  });
}
