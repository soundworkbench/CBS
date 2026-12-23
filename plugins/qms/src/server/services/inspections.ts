import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  QMS_INSPECTION_VERDICTS, type QmsInspectionRecord, type QmsMeasurement, type QmsSipTemplate,
} from '../../shared/inspection';
import { QmsAccessError, type TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { readQmsLineCatalog } from '../platform-settings';
import { insertTimestamps } from '../timestamps';
import type { PlmBridge } from '../plm-bridge';
import { createInspectionNcr } from '../qms-service';
import { issueDecisionProof } from './decisionProof';
import { audit, checkVersion, code, invalid, listRecords, newCode, parse, positiveId, record, text, type Params } from './inspectionDb';
import { activeSip, enforceExMode, itemName, mode, partCode, requiresExProof, safetyProfile, stage } from './sip';

const productLine = code(128);
const verdictSchema = z.enum(QMS_INSPECTION_VERDICTS);
const measurement = z.object({
  name: itemName, spec: text(250).default(''), actual: z.union([z.number().finite(), text(200).pipe(z.string().min(1))]),
  pass: z.boolean().optional(),
});
const inspection = z.object({
  inspectionCode: code().optional(), partCode, stage, lotNo: code(100), sipId: positiveId.nullish(),
  partName: text(200).default(''), supplierName: text(200).default(''), productLine: productLine.optional(),
  sampleQty: z.number().int().positive().max(10_000_000), defectQty: z.number().int().nonnegative().default(0),
  defectCategory: text(120).default(''), exProof: z.boolean().default(false), ruleMode: mode.optional(),
  verdict: verdictSchema.optional(), measurementsJson: z.array(measurement).max(100).default([]),
}).refine(v => v.defectQty <= v.sampleQty);

function judge(input: z.output<typeof inspection>, sip?: QmsSipTemplate) {
  const specs = new Map(sip?.itemsJson.map(i => [i.name, i]));
  const seen = new Set<string>();
  let allAutomatic = input.measurementsJson.length > 0;
  const measurements = input.measurementsJson.map<QmsMeasurement>(({ name, spec, actual, pass }) => {
    const item = specs.get(name);
    if (seen.has(name) || (sip && !item)) invalid('测量项重复或与规范不一致');
    seen.add(name);
    if (item && (item.minVal !== undefined || item.maxVal !== undefined)) {
      if (typeof actual === 'string' && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(actual)) invalid('公差项必须为数值');
      const value = Number(actual);
      if (!Number.isFinite(value)) invalid('无效测量值');
      if (pass === false) allAutomatic = false;
      pass = pass !== false && (item.minVal === undefined || value >= item.minVal) &&
        (item.maxVal === undefined || value <= item.maxVal);
    } else {
      allAutomatic = false;
      if (pass === undefined) invalid('定性项目需要填写判定结果');
    }
    return { name, spec: item?.spec ?? spec, actual, pass };
  });
  if (sip && seen.size !== specs.size) invalid('未完成全部规范项目');
  const failed = measurements.some(m => !m.pass);
  const { defectQty } = input;
  const verdict = failed || (defectQty > 0 && input.verdict !== 'conditional') ? 'fail' : input.verdict ?? 'pass';
  if (verdict === 'fail' && defectQty <= 0) {
    throw new QmsAccessError('DEFECT_QTY_REQUIRED', 400, '不合格检验的不良数量必须大于 0');
  }
  return { measurements, allAutomatic, defectQty, verdict };
}

// Lines that were disabled or removed stay searchable while inspections still refer to them.
async function checkLineFilter(db: Database, value: unknown) {
  if (value === undefined || value === '') return;
  const line = parse(productLine, value);
  if ((await readQmsLineCatalog(db)).lines.some(item => item.code === line)) return;
  const [used] = await execSql(db, 'SELECT 1 FROM qms_inspections WHERE product_line=$1 LIMIT 1', [line]);
  if (!used) invalid('产线不存在');
}

// Databases created before the shared catalog still restrict this column to the six built-in lines.
export function rethrowLineConstraint(error: unknown): never {
  if (!error || typeof error !== 'object') throw error;
  const { constraint, parent } = error as { constraint?: string; parent?: { constraint?: string } | null };
  if ((constraint ?? parent?.constraint) === 'qms_inspections_product_line_check') {
    throw new QmsAccessError('PRODUCT_LINE_RESTRICTED', 409, '当前数据库仍仅允许内置产线，请联系系统管理员解除限制后再登记该产线');
  }
  throw error;
}

export async function listInspections(db: Database, query: Params) {
  await checkLineFilter(db, query.productLine);
  return listRecords<QmsInspectionRecord>(db, 'qms_inspections', query, {
    partCode, stage, lotNo: code(100), sipId: positiveId, verdict: verdictSchema, productLine, inspectionCode: code(),
    exProof: z.union([z.boolean(), z.enum(['true', 'false']).transform(v => v === 'true')]),
  }, { columns: ['inspection_code', 'part_code', 'part_name', 'lot_no', 'supplier_name'] });
}

export async function getInspection(db: Database, query: Params, tx?: unknown, lock = false) {
  const id = query.id ?? query.inspectionId;
  const sql = 'SELECT * FROM qms_inspections WHERE ' + (id !== undefined ? 'id=$1' : 'inspection_code=$1');
  const key = id !== undefined ? parse(positiveId, id) : parse(code(), query.inspectionCode);
  const [row] = await execSql(db, sql + (lock ? ' FOR UPDATE' : ''), [key], tx);
  return record<QmsInspectionRecord>(row);
}

export async function createInspection(db: Database, actor: TrustedQmsActor, raw: Params, bridge?: PlmBridge) {
  const input = parse(inspection, raw);
  const catalog = await readQmsLineCatalog(db);
  // An omitted line means unclassified and is always accepted.
  if (input.productLine !== undefined && !catalog.lines.some(item => item.code === input.productLine)) {
    invalid('产线不存在或已停用');
  }
  const plmEx = await safetyProfile(bridge, input.partCode);
  return withQmsTransaction(db, async tx => {
    const sip = input.sipId ? await activeSip(db, input.sipId, input.partCode, input.stage, tx) : undefined;
    const exProof = input.exProof || !!plmEx || !!sip?.exProofRequired || await requiresExProof(db, input.partCode, tx);
    const ruleMode = input.ruleMode ?? sip?.inspectionMode ?? 'normal';
    enforceExMode(exProof, ruleMode);
    if (sip && ((sip.inspectionMode === 'tightened' && ruleMode !== 'tightened') ||
        (sip.inspectionMode === 'normal' && ruleMode === 'reduced'))) invalid('不能自行放宽规范检验模式');
    const { measurements, defectQty, verdict, allAutomatic } = judge(input, sip);
    const inspectionCode = input.inspectionCode ?? newCode('INS');
    const timestamps = await insertTimestamps(db, 'qms_inspections', tx);
    const [created] = await execSql(db, `INSERT INTO qms_inspections
      (inspection_code,stage,sip_id,part_code,part_name,lot_no,supplier_name,product_line,sample_qty,defect_qty,
       defect_category,measurements_json,verdict,rule_mode,ex_proof,inspector_name,inspected_at${timestamps.columns})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,NOW()${timestamps.values}) RETURNING *`,
    [inspectionCode, input.stage, input.sipId ?? null, input.partCode, input.partName, input.lotNo, input.supplierName,
      input.productLine ?? 'other', input.sampleQty, defectQty, input.defectCategory, JSON.stringify(measurements), verdict,
      ruleMode, exProof, actor.displayName], tx).catch(rethrowLineConstraint);
    const proof = await issueDecisionProof(db, tx, actor, {
      decisionType: 'inspection_release', subjectType: 'qms_inspections', subjectId: Number(created.id), subjectCode: inspectionCode,
      trustLevel: exProof || allAutomatic ? 'constitutional_proven' : 'certified_rule',
      verdict: verdict === 'fail' ? 'blocked' : verdict,
      inputSnapshotJson: {
        partCode: input.partCode, lotNo: input.lotNo, stage: input.stage, sampleQty: input.sampleQty,
        defectQty, defectCategory: input.defectCategory, ruleMode, exProof, measurementsJson: measurements,
        sip: sip ? { id: sip.id, rowVersion: sip.rowVersion, itemsJson: sip.itemsJson, aqlLevel: sip.aqlLevel } : null,
      },
      checksJson: { plmEx, allAutomatic, failedItems: measurements.filter(m => !m.pass).map(m => m.name), verdict },
    }, { 'platform/product_lines': catalog.configVersion });
    const [saved] = await execSql(db, 'UPDATE qms_inspections SET proof_id=$2,proof_code=$3 WHERE id=$1 RETURNING *',
      [created.id, proof.id, proof.proofCode], tx);
    const item = record<QmsInspectionRecord>(saved);
    await audit(db, tx, actor, 'qms_inspections', inspectionCode, '登记检验', { ...item });
    return item;
  });
}

export async function escalateInspectionToNcr(db: Database, actor: TrustedQmsActor, raw: Params) {
  return withQmsTransaction(db, async tx => {
    const before = await getInspection(db, raw, tx, true);
    if (before.linkedNcrId) throw new QmsAccessError('ALREADY_ESCALATED', 409, '已转不合格品单');
    checkVersion(before.rowVersion, parse(positiveId.optional(), raw.expectedVersion ?? raw.rowVersion));
    if (before.verdict === 'pass' || before.defectQty < 1) invalid('只能转交有不良记录的检验单');
    const failures = before.measurementsJson.filter(m => !m.pass).map(m => `${m.name} ${m.actual}（${m.spec}）`);
    const ncr = await createInspectionNcr(db, actor, {
      ncrCode: newCode('NCR'), title: '检验不良 ' + before.inspectionCode, sourceStage: before.stage,
      partCode: before.partCode, partName: before.partName, lotNo: before.lotNo, defectQty: before.defectQty,
      isExplosionProof: before.exProof, description: [before.defectCategory, ...failures].filter(Boolean).join('；').slice(0, 2000),
    }, tx);
    const [row] = await execSql(db, `UPDATE qms_inspections SET linked_ncr_id=$2,linked_ncr_code=$3,
      row_version=row_version+1 WHERE id=$1 RETURNING *`, [before.id, ncr.id, ncr.ncrCode], tx);
    const item = record<QmsInspectionRecord>(row);
    await audit(db, tx, actor, 'qms_inspections', item.inspectionCode, '检验不良转 NCR',
      { linkedNcrCode: ncr.ncrCode, rowVersion: item.rowVersion }, { rowVersion: before.rowVersion });
    return { item, ncr };
  });
}
