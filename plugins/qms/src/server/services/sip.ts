import type { Database } from '@nocobase/database';
import { z } from 'zod';
import {
  QMS_INSPECTION_MODES, QMS_INSPECTION_STAGES, type QmsInspectionSuggestion,
  type QmsSipTemplate, type QmsInspectionStage,
} from '../../shared/inspection';
import { QmsAccessError, type TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { readInspectionRules } from '../platform-settings';
import { insertTimestamps } from '../timestamps';
import type { PlmBridge } from '../plm-bridge';
import { audit, checkVersion, code, invalid, listRecords, newCode, parse, positiveId, record, text, type Params } from './inspectionDb';

export const stage = z.enum(QMS_INSPECTION_STAGES);
export const mode = z.enum(QMS_INSPECTION_MODES);
export const partCode = code(80);
export const itemName = text(100).pipe(z.string().min(1));
const status = z.enum(['active', 'retired']);
const sipItem = z.object({
  name: itemName, spec: text(250).pipe(z.string().min(1)), unit: text(30).optional(),
  minVal: z.number().finite().optional(), maxVal: z.number().finite().optional(),
}).refine(i => i.minVal === undefined || i.maxVal === undefined || i.minVal <= i.maxVal);
const template = z.object({
  sipCode: code().optional(), partCode, stage, partCategory: text(100).default(''),
  aqlLevel: z.union([text(50), z.number().finite().nonnegative().transform(String)]).default(''),
  inspectionMode: mode.default('normal'), exProofRequired: z.boolean().default(false),
  itemsJson: z.array(sipItem).min(1).max(100).refine(items => new Set(items.map(i => i.name)).size === items.length),
  status: status.default('active'),
});

export function enforceExMode(exProof: boolean, ruleMode: string) {
  if (exProof && ruleMode === 'reduced') {
    throw new QmsAccessError('EX_PROOF_NO_REDUCED', 400, '防爆件禁止放宽检验');
  }
}

export function listSipTemplates(db: Database, query: Params) {
  return listRecords<QmsSipTemplate>(db, 'qms_sip_templates', query, {
    partCode, stage, status, sipCode: code(),
  }, { columns: ['sip_code', 'part_code', 'part_category'] });
}

export async function saveSipTemplate(db: Database, actor: TrustedQmsActor, raw: Params, update: boolean) {
  return withQmsTransaction(db, async tx => {
    let before: QmsSipTemplate | undefined;
    if (update) {
      const id = parse(positiveId, raw.id ?? raw.sipId);
      const [row] = await execSql(db, 'SELECT * FROM qms_sip_templates WHERE id=$1 FOR UPDATE', [id], tx);
      before = record<QmsSipTemplate>(row);
      checkVersion(before.rowVersion, parse(positiveId, raw.expectedVersion ?? raw.rowVersion));
    }
    const input = parse(template, { ...before, ...raw });
    enforceExMode(input.exProofRequired, input.inspectionMode);
    const values = [input.partCode, input.stage, input.partCategory, input.aqlLevel, input.inspectionMode,
      input.exProofRequired, JSON.stringify(input.itemsJson), input.status];
    const timestamps = await insertTimestamps(db, 'qms_sip_templates', tx);
    const [saved] = before
      ? await execSql(db, `UPDATE qms_sip_templates SET part_code=$1,stage=$2,part_category=$3,aql_level=$4,
          inspection_mode=$5,ex_proof_required=$6,items_json=$7::jsonb,status=$8,row_version=row_version+1
          WHERE id=$9 RETURNING *`, [...values, before.id], tx)
      : await execSql(db, `INSERT INTO qms_sip_templates (part_code,stage,part_category,aql_level,inspection_mode,
          ex_proof_required,items_json,status,sip_code,created_by${timestamps.columns})
          VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10${timestamps.values}) RETURNING *`,
        [...values, input.sipCode ?? newCode('SIP'), actor.displayName], tx);
    const item = record<QmsSipTemplate>(saved);
    await audit(db, tx, actor, 'qms_sip_templates', item.sipCode, update ? '更新检验规范' : '创建检验规范',
      { ...item }, before && { ...before });
    return item;
  });
}

export async function safetyProfile(bridge: PlmBridge | undefined, part: string): Promise<boolean | null> {
  if (!bridge) return null;
  try {
    const result = await bridge('qmsPartSafetyProfile', { sapCode: part }) as Params;
    const flags = [result.isExProof, result.exProof];
    return flags.includes(true) ? true : flags.includes(false) ? false : null;
  } catch {
    return null;
  }
}

export async function requiresExProof(db: Database, part: string, tx?: unknown) {
  const rows = await execSql(db, `SELECT 1 FROM qms_sip_templates WHERE part_code=$1
    AND status='active' AND ex_proof_required LIMIT 1`, [part], tx);
  return rows.length > 0;
}

export async function activeSip(db: Database, id: number, part?: string, requestedStage?: QmsInspectionStage, tx?: unknown) {
  const [row] = await execSql(db, 'SELECT * FROM qms_sip_templates WHERE id=$1 FOR SHARE', [id], tx);
  const sip = record<QmsSipTemplate>(row);
  if (sip.status !== 'active' || (part && part !== sip.partCode) || (requestedStage && requestedStage !== sip.stage)) {
    invalid('规范已停用或物料、阶段不匹配');
  }
  return sip;
}

export async function suggestInspectionMode(db: Database, query: Params, bridge?: PlmBridge): Promise<QmsInspectionSuggestion> {
  const sip = query.sipId === undefined ? undefined : await activeSip(db, parse(positiveId, query.sipId),
    parse(partCode.optional(), query.partCode), parse(stage.optional(), query.stage));
  const part = parse(partCode, query.partCode ?? sip?.partCode);
  const phase = parse(stage, query.stage ?? sip?.stage);
  const { value: rules } = await readInspectionRules(db);
  const history = Math.max(rules.tightenWindowLots, rules.reduceConsecutivePassLots, rules.minConfidenceLots);
  // Multiple inspections of one lot must not inflate the sample count.
  const lots = await execSql(db, `SELECT lot_no, bool_or(verdict='fail') AS failed,
    bool_and(verdict='pass') AS passed, bool_or(ex_proof) AS ex
    FROM qms_inspections WHERE part_code=$1 AND stage=$2 GROUP BY lot_no
    ORDER BY max(inspected_at) DESC, max(id) DESC LIMIT $3::int`, [part, phase, history]);
  const recentFailCount = lots.slice(0, rules.tightenWindowLots).filter(row => row.failed).length;
  const streak = lots.slice(0, rules.reduceConsecutivePassLots);
  const ex = query.exProofRequired === true || query.exProofRequired === 'true' || lots.some(row => row.ex) ||
    await requiresExProof(db, part) || await safetyProfile(bridge, part);
  return {
    sampleSize: lots.length, recentFailCount,
    trustLevel: lots.length < rules.minConfidenceLots ? 'empirical_estimate' : 'certified_rule',
    suggestedMode: recentFailCount >= rules.tightenFailThreshold ? 'tightened' :
      streak.length === rules.reduceConsecutivePassLots && streak.every(row => row.passed) && !ex ? 'reduced' : 'normal',
  };
}
