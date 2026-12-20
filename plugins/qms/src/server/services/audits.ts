import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  QMS_AUDIT_STATUSES, QMS_AUDIT_TYPES, QMS_CLAUSE_RESULTS, QMS_FINDING_SEVERITIES, QMS_FINDING_STATUSES,
  QMS_STANDARD_SETS, type QmsAudit, type QmsAuditClause, type QmsAuditFinding, type QmsAuditSummary, type QmsAuditReadOnlyPack,
} from '../../shared/compliance';
import { QmsAccessError, type TrustedQmsActor } from '../access-control';
import { execSql, requireQmsTransaction } from '../db';
import { insertTimestamps } from '../timestamps';
import { createLinkedCapa } from '../plm-bridge/issues';
import { audit, checkVersion, code, invalid, listRecords, parse, positiveId, record, text, type Params } from './inspectionDb';

const auditType = z.enum(QMS_AUDIT_TYPES);
const standardSet = z.enum(QMS_STANDARD_SETS);
const severity = z.enum(QMS_FINDING_SEVERITIES);
const packFields = {
  readOnlyPackEnabled: z.boolean().optional(),
  packEvidenceCodesJson: z.array(code(80)).max(200).optional(),
};
const plan = z.object({
  title: text(200).pipe(z.string().min(1)), auditType, standardSet, plannedDate: z.string().date(),
  auditScope: text(2000).default(''), ...packFields,
});
const checklistUpdate = z.object({
  checklistJson: z.array(z.object({
    clauseCode: code(), clauseTitle: text(200).optional(), result: z.enum(QMS_CLAUSE_RESULTS), note: text(2000).optional(),
  })).min(1).max(100).optional(),
  status: z.enum(QMS_AUDIT_STATUSES).optional(), ...packFields,
});
const finding = z.object({
  auditId: positiveId, clauseCode: code(), severity,
  description: text(2000).pipe(z.string().min(1)), evidenceSummary: text(2000).default(''),
});

function template(standard: QmsAudit['standardSet']): QmsAuditClause[] {
  const iso = [['7.5', '成文信息控制'], ['8.5', '生产和服务提供'], ['9.2', '内部审核'], ['10.2', '不合格和纠正措施']];
  const ex = [['EX-01', '防爆图样与认证基线一致性'], ['EX-02', '关键件及变更控制'], ['EX-03', '例行检验与防爆标志']];
  const clauses = standard === 'combined' ? [...iso, ...ex] : standard === 'iso9001' ? iso : ex;
  return clauses.map(([clauseCode, clauseTitle]) => ({ clauseCode, clauseTitle, result: 'pending' }));
}

async function allocateCode(db: Database, tx: unknown, table: 'qms_audits' | 'qms_audit_findings') {
  const [row] = await execSql(db, `SELECT nextval(pg_get_serial_sequence($1,'id')) AS id,
    EXTRACT(YEAR FROM CURRENT_DATE) AS year`, [table], tx);
  const prefix = table === 'qms_audits' ? 'AUD' : 'AFD';
  return [row.id, [prefix, row.year, String(row.id).padStart(4, '0')].join('-')];
}

export async function createAudit(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(plan, raw);
  return requireQmsTransaction(db, async tx => {
    const [id, auditCode] = await allocateCode(db, tx, 'qms_audits');
    const timestamps = await insertTimestamps(db, 'qms_audits', tx);
    const [row] = await execSql(db, `INSERT INTO qms_audits
      (id,audit_code,title,audit_type,standard_set,planned_date,lead_auditor,audit_scope,checklist_json,
       status,read_only_pack_enabled,pack_evidence_codes_json${timestamps.columns})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,'planned',$10,$11::jsonb${timestamps.values}) RETURNING *`,
    [id, auditCode, input.title, input.auditType, input.standardSet, input.plannedDate, actor.displayName,
      input.auditScope, JSON.stringify(template(input.standardSet)), input.readOnlyPackEnabled ?? false,
      JSON.stringify(input.packEvidenceCodesJson ?? [])], tx);
    const item = record<QmsAudit>(row);
    await audit(db, tx, actor, 'qms_audits', item.auditCode, '制定审核计划', { ...item });
    return item;
  });
}

async function findAudit(db: Database, query: Params, tx?: unknown) {
  const id = query.auditId ?? query.id;
  const [row] = await execSql(db, 'SELECT * FROM qms_audits WHERE ' +
    (id === undefined ? 'audit_code=$1' : 'id=$1') + (tx ? ' FOR UPDATE' : ''),
  [id === undefined ? parse(code(), query.auditCode) : parse(positiveId, id)], tx);
  return record<QmsAudit>(row);
}

async function summaries(db: Database, items: QmsAudit[], tx?: unknown): Promise<QmsAuditSummary[]> {
  if (!items.length) return [];
  const rows = await execSql(db, `SELECT f.audit_id, COUNT(*) AS total,
      COUNT(*) FILTER (WHERE f.status='verified_closed' OR c.status='closed') AS closed
    FROM qms_audit_findings f LEFT JOIN qms_capa c ON c.id=f.linked_capa_id
    WHERE f.audit_id IN (SELECT value::bigint FROM jsonb_array_elements_text($1::jsonb))
    GROUP BY f.audit_id`, [JSON.stringify(items.map(item => item.id))], tx);
  const counts = new Map(rows.map(row => [Number(row.audit_id), row]));
  return items.map(item => {
    const row = counts.get(item.id);
    const findingCount = Number(row?.total ?? 0);
    const closedFindingCount = Number(row?.closed ?? 0);
    return { ...item, findingCount, closedFindingCount,
      closureRatePct: findingCount ? Math.round(10000 * closedFindingCount / findingCount) / 100 : 0 };
  });
}

export async function listAudits(db: Database, query: Params) {
  const result = await listRecords<QmsAudit>(db, 'qms_audits', query, {
    auditType, standardSet, status: z.enum(QMS_AUDIT_STATUSES), auditCode: code(),
    readOnlyPackEnabled: z.union([z.boolean(), z.enum(['true', 'false'])]),
  });
  return { ...result, items: await summaries(db, result.items) };
}

export async function getAudit(db: Database, query: Params) {
  const [item] = await summaries(db, [await findAudit(db, query)]);
  const rows = await execSql(db, 'SELECT * FROM qms_audit_findings WHERE audit_id=$1 ORDER BY id', [item.id]);
  return { item, findings: rows.map(row => record<QmsAuditFinding>(row)) };
}

export function listAuditFindings(db: Database, query: Params) {
  return listRecords<QmsAuditFinding>(db, 'qms_audit_findings', query, {
    auditId: positiveId, severity, status: z.enum(QMS_FINDING_STATUSES),
  });
}

function mergeChecklist(before: QmsAuditClause[], updates: z.infer<typeof checklistUpdate>['checklistJson']) {
  if (!updates) return before;
  const changes = new Map(updates.map(c => [c.clauseCode, c]));
  if (changes.size !== updates.length || updates.some(u => !before.some(c => c.clauseCode === u.clauseCode))) {
    invalid('审核条款重复或不在模板内');
  }
  return before.map(clause => {
    const change = changes.get(clause.clauseCode);
    return change ? { ...clause, result: change.result, note: change.note ?? clause.note } : clause;
  });
}

export async function updateAuditChecklist(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(checklistUpdate, raw);
  if (!Object.keys(input).length) invalid('请提供审核更新内容');
  return requireQmsTransaction(db, async tx => {
    const before = await findAudit(db, raw, tx);
    checkVersion(before.rowVersion, parse(positiveId, raw.rowVersion ?? raw.expectedVersion));
    const checklist = mergeChecklist(before.checklistJson, input.checklistJson);
    const status = input.status ?? (input.checklistJson && before.status === 'planned' ? 'in_progress' : before.status);
    if (before.status === 'closed' && (input.checklistJson || status !== 'closed')) {
      throw new QmsAccessError('INVALID_STATE', 409, '已关闭的审核禁止修改检查表');
    }
    if (status !== before.status) {
      const [summary] = await summaries(db, [before], tx);
      const unresolved = summary.closedFindingCount < summary.findingCount;
      if (status === 'planned' || (unresolved && status !== 'findings_open') ||
          (status === 'closed' && checklist.some(c => c.result === 'pending'))) {
        throw new QmsAccessError('INVALID_STATE', 409, '请核对审核进度及未闭环发现项');
      }
    }
    const [row] = await execSql(db, `UPDATE qms_audits SET checklist_json=$2::jsonb,status=$3,
      read_only_pack_enabled=$4,pack_evidence_codes_json=$5::jsonb,row_version=row_version+1 WHERE id=$1 RETURNING *`,
    [before.id, JSON.stringify(checklist), status, input.readOnlyPackEnabled ?? before.readOnlyPackEnabled,
      JSON.stringify(input.packEvidenceCodesJson ?? before.packEvidenceCodesJson)], tx);
    const item = record<QmsAudit>(row);
    await audit(db, tx, actor, 'qms_audits', item.auditCode, '更新检查表与迎审配置', { ...item }, { ...before });
    return item;
  });
}

export async function createAuditFinding(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(finding, raw);
  return requireQmsTransaction(db, async tx => {
    const parent = await findAudit(db, input, tx);
    checkVersion(parent.rowVersion, parse(positiveId.optional(), raw.rowVersion ?? raw.expectedVersion));
    if (parent.status === 'closed') throw new QmsAccessError('INVALID_STATE', 409, '审核已关闭');
    if (!parent.checklistJson.some(c => c.clauseCode === input.clauseCode)) invalid('发现项须关联本次审核的条款');
    const [id, findingCode] = await allocateCode(db, tx, 'qms_audit_findings');
    const timestamps = await insertTimestamps(db, 'qms_audit_findings', tx);
    const [row] = await execSql(db, `INSERT INTO qms_audit_findings
      (id,finding_code,audit_id,audit_code,clause_code,severity,description,evidence_summary,status,created_by${timestamps.columns})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'open',$9${timestamps.values}) RETURNING *`,
    [id, findingCode, parent.id, parent.auditCode, input.clauseCode, input.severity, input.description,
      input.evidenceSummary, actor.displayName], tx);
    await execSql(db, `UPDATE qms_audits SET status='findings_open',row_version=row_version+1 WHERE id=$1`, [parent.id], tx);
    const item = record<QmsAuditFinding>(row);
    await audit(db, tx, actor, 'qms_audit_findings', item.findingCode, '登记审核发现项', { ...item });
    return item;
  });
}

export async function escalateFindingToCapa(db: Database, actor: TrustedQmsActor, raw: Params) {
  const id = parse(positiveId, raw.findingId ?? raw.id);
  return requireQmsTransaction(db, async tx => {
    const [locked] = await execSql(db, 'SELECT * FROM qms_audit_findings WHERE id=$1 FOR UPDATE', [id], tx);
    const before = record<QmsAuditFinding>(locked);
    if (before.linkedCapaId) throw new QmsAccessError('ALREADY_ESCALATED', 409, '发现项已转入 CAPA');
    checkVersion(before.rowVersion, parse(positiveId, raw.rowVersion ?? raw.expectedVersion));
    if (before.status !== 'open') throw new QmsAccessError('INVALID_STATE', 409, '发现项已关闭');
    const capa = await createLinkedCapa(db, tx, actor, {
      title: [before.auditCode, before.clauseCode, before.description].join(' ').slice(0, 200),
      mode: before.severity === 'major_nc' ? 'standard_8d' : 'light_capa', occurrenceCause: before.description,
      partCode: '', lotNo: '', serialNo: '', exProof: false, issueCode: null,
    });
    if (!capa) throw new QmsAccessError('ALREADY_ESCALATED', 409, '发现项已转入 CAPA');
    const [row] = await execSql(db, `UPDATE qms_audit_findings SET status='capa_linked',linked_capa_id=$2,
      linked_capa_code=$3,row_version=row_version+1 WHERE id=$1 RETURNING *`, [id, capa.id, capa.capaCode], tx);
    const item = record<QmsAuditFinding>(row);
    await audit(db, tx, actor, 'qms_audit_findings', item.findingCode, '转入纠正预防措施',
      { status: item.status, linkedCapaCode: capa.capaCode, auditCode: item.auditCode }, { status: before.status });
    return { item, capa };
  });
}

export async function getAuditReadOnlyPack(db: Database, query: Params): Promise<QmsAuditReadOnlyPack> {
  const id = query.auditId ?? query.id;
  // One snapshot for the switch, checklist and exact code matches. Never expand related objects or proof inputs.
  const [row] = await execSql(db, `SELECT a.audit_code,a.title,a.audit_type,a.standard_set,a.planned_date,
      a.audit_scope,a.checklist_json,
      (SELECT jsonb_agg(jsonb_build_object('findingCode',f.finding_code,'clauseCode',f.clause_code,
        'severity',f.severity,'description',f.description,'evidenceSummary',f.evidence_summary,'status',f.status)
        ORDER BY f.id) FROM qms_audit_findings f WHERE f.audit_id=a.id) AS findings,
      (SELECT jsonb_agg(jsonb_build_object('docCode',d.doc_code,'revision',d.revision,'title',d.title,
        'docLevel',d.doc_level,'effectiveAt',d.effective_at,'contentSummary',d.content_summary) ORDER BY d.id)
        FROM qms_controlled_docs d WHERE d.status='effective'
          AND d.doc_code IN (SELECT jsonb_array_elements_text(a.pack_evidence_codes_json))) AS documents,
      (SELECT jsonb_agg(jsonb_build_object('proofCode',p.proof_code,'decisionType',p.decision_type,
        'verdict',p.verdict,'trustLevel',p.trust_level,'ruleVersion',p.rule_version,
        'canonicalSha256',p.canonical_sha256,'issuedAt',p.issued_at) ORDER BY p.id)
        FROM qms_decision_proofs p WHERE p.proof_code IN (SELECT jsonb_array_elements_text(a.pack_evidence_codes_json)))
        AS decision_proofs
    FROM qms_audits a WHERE a.read_only_pack_enabled IS TRUE AND ` + (id === undefined ? 'a.audit_code=$1' : 'a.id=$1'),
  [id === undefined ? parse(code(), query.auditCode) : parse(positiveId, id)]);
  if (!row) throw new QmsAccessError('PACK_DISABLED', 403, '迎审资料包未开启');
  const { findings, documents, decisionProofs, ...audit } = record<
    QmsAuditReadOnlyPack['audit'] & Omit<QmsAuditReadOnlyPack, 'audit'>
  >(row);
  return { audit, findings: findings ?? [], documents: documents ?? [], decisionProofs: decisionProofs ?? [] };
}
