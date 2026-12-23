import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { QMS_DOC_LEVELS, QMS_DOC_STATUSES, type QmsControlledDoc } from '../../shared/compliance';
import { QmsAccessError, type TrustedQmsActor } from '../access-control';
import { execSql, requireQmsTransaction } from '../db';
import { readInspectionRules } from '../platform-settings';
import { insertTimestamps } from '../timestamps';
import { publishTrainingDoc } from '../qms-service';
import { audit, checkVersion, code, listRecords, parse, positiveId, record, text, type Params } from './inspectionDb';

const docCode = code(80).min(2);
const docLevel = z.enum(QMS_DOC_LEVELS);
const draft = z.object({
  docCode, revision: code(40), title: text(200).pipe(z.string().min(2)), docLevel,
  reviewCycleDays: positiveId.pipe(z.number().max(36500)).optional(),
  plmFileId: code(128).nullish(), plmDocRev: code(80).nullish(), contentSummary: text(4000).default(''),
}).refine(d => !!d.plmFileId === !!d.plmDocRev);
const publication = z.object({
  triggerTraining: z.boolean().default(false), assigneeUserIds: z.array(positiveId).max(500).optional(),
  dueInDays: positiveId.pipe(z.number().max(365)).optional(),
});

export async function createControlledDoc(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(draft, raw);
  const reviewCycleDays = input.reviewCycleDays ?? (await readInspectionRules(db)).value.defaultDocReviewCycleDays;
  return requireQmsTransaction(db, async tx => {
    const timestamps = await insertTimestamps(db, 'qms_controlled_docs', tx);
    const [row] = await execSql(db, `INSERT INTO qms_controlled_docs
      (doc_code,revision,title,doc_level,status,review_cycle_days,plm_file_id,plm_doc_rev,
       content_summary,training_triggered,owner_name${timestamps.columns})
      VALUES ($1,$2,$3,$4,'draft',$5,$6,$7,$8,false,$9${timestamps.values}) RETURNING *`,
    [input.docCode, input.revision, input.title, input.docLevel, reviewCycleDays,
      input.plmFileId ?? null, input.plmDocRev ?? null, input.contentSummary, actor.displayName], tx);
    const item = record<QmsControlledDoc>(row);
    await audit(db, tx, actor, 'qms_controlled_docs', String(item.id), '创建体系文件草稿',
      { docCode: item.docCode, revision: item.revision, status: item.status });
    return item;
  });
}

export async function publishControlledDoc(db: Database, actor: TrustedQmsActor, raw: Params) {
  const id = parse(positiveId, raw.id ?? raw.docId);
  const version = parse(positiveId, raw.rowVersion ?? raw.expectedVersion);
  const input = parse(publication, raw);
  return requireQmsTransaction(db, async tx => {
    // Lock revisions in a stable order even if two administrators choose different drafts.
    const rows = await execSql(db, `SELECT * FROM qms_controlled_docs WHERE doc_code =
      (SELECT doc_code FROM qms_controlled_docs WHERE id=$1) ORDER BY id FOR UPDATE`, [id], tx);
    const before = record<QmsControlledDoc>(rows.find(row => Number(row.id) === id));
    checkVersion(before.rowVersion, version);
    if (before.status !== 'draft' && before.status !== 'reviewing') {
      throw new QmsAccessError('INVALID_STATE', 409, '仅草稿或审核中文件可签批');
    }
    const retired = await execSql(db, `UPDATE qms_controlled_docs SET status='obsolete', obsoleted_at=NOW(),
      superseded_by_id=$2,row_version=row_version+1 WHERE doc_code=$1 AND status='effective' RETURNING id,revision`,
    [before.docCode, id], tx);
    const [row] = await execSql(db, `UPDATE qms_controlled_docs SET status='effective', effective_at=NOW(),
      next_review_at=NOW()+review_cycle_days*INTERVAL '1 day', approved_by=$2, training_triggered=$3,
      row_version=row_version+1 WHERE id=$1 RETURNING *`, [id, actor.displayName, input.triggerTraining], tx);
    const item = record<QmsControlledDoc>(row);
    const training = input.triggerTraining ? await publishTrainingDoc(db, actor, {
      docCode: item.docCode, docVersion: item.revision, docName: item.title, effectiveAt: item.effectiveAt,
      assigneeUserIds: input.assigneeUserIds, dueInDays: input.dueInDays,
    }, tx) : null;
    for (const old of retired) {
      await audit(db, tx, actor, 'qms_controlled_docs', String(old.id), '新版生效，旧版作废',
        { status: 'obsolete', supersededById: id }, { status: 'effective', revision: old.revision });
    }
    await audit(db, tx, actor, 'qms_controlled_docs', String(id), '签批体系文件',
      { docCode: item.docCode, revision: item.revision, status: item.status, nextReviewAt: item.nextReviewAt,
        trainingTriggered: item.trainingTriggered, rowVersion: item.rowVersion }, { status: before.status, rowVersion: version });
    return { item, training };
  });
}

export async function listControlledDocs(db: Database, query: Params) {
  const result = await listRecords<QmsControlledDoc>(db, 'qms_controlled_docs', query, {
    docCode, docLevel, status: z.enum(QMS_DOC_STATUSES),
  });
  const includeBaseline = parse(z.union([z.boolean(), z.enum(['true', 'false'])]), query.includeBaseline ?? false);
  return { ...result, items: result.items.map(({ contentSummary, plmFileId, plmDocRev, ...metadata }) =>
    (includeBaseline === true || includeBaseline === 'true') && metadata.status !== 'obsolete'
      ? { ...metadata, plmFileId, plmDocRev } : metadata) };
}

export async function getControlledDoc(db: Database, actor: TrustedQmsActor, query: Params) {
  const id = query.id ?? query.docId;
  const [row] = id !== undefined
    ? await execSql(db, 'SELECT * FROM qms_controlled_docs WHERE id=$1', [parse(positiveId, id)])
    : await execSql(db, 'SELECT * FROM qms_controlled_docs WHERE doc_code=$1 AND revision=$2',
      [parse(docCode, query.docCode), parse(code(40), query.revision)]);
  const item = record<QmsControlledDoc>(row);
  if (item.status !== 'obsolete' || actor.capabilities.canManageSettings) return { item, obsoleteBlocked: false };
  const { contentSummary, plmFileId, plmDocRev, ...metadata } = item;
  const [current] = await execSql(db, `SELECT id,doc_code,revision,title FROM qms_controlled_docs
    WHERE doc_code=$1 AND status='effective'`, [item.docCode]);
  return { item: metadata, obsoleteBlocked: true,
    replacement: current ? record<Pick<QmsControlledDoc, 'id' | 'docCode' | 'revision' | 'title'>>(current) : null };
}
