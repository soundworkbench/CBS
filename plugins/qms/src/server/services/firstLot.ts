import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { QMS_FIRST_LOT_VERDICTS, type QmsFirstLotTrack } from '../../shared/inspection';
import { QmsAccessError, type TrustedQmsActor } from '../access-control';
import { execSql, withQmsTransaction } from '../db';
import { insertTimestamps } from '../timestamps';
import { audit, checkVersion, code, invalid, listRecords, newCode, parse, positiveId, record, text, type Params } from './inspectionDb';
import { getInspection } from './inspections';
import { partCode } from './sip';
import { percentage } from './inspectionAnalytics';

const createTrack = z.object({
  trackCode: code().optional(), ecnCode: code(80), partCode, lotNo: code(100), notes: text(2000).default(''),
  capaId: positiveId.nullish(), capaCode: code().nullish(), inspectionId: positiveId.nullish(), inspectionCode: code().nullish(),
});

export function listFirstLotTracks(db: Database, query: Params) {
  return listRecords<QmsFirstLotTrack>(db, 'qms_ecn_first_lot_tracks', query, {
    partCode, lotNo: code(100), ecnCode: code(80), capaId: positiveId, verdict: z.enum(QMS_FIRST_LOT_VERDICTS),
  }, { columns: ['track_code', 'ecn_code', 'part_code', 'lot_no', 'capa_code'] });
}

async function matchedInspection(db: Database, tx: unknown, lot: { partCode: string; lotNo: string }, params: Params) {
  const item = await getInspection(db, params, tx);
  if (item.partCode !== lot.partCode || item.lotNo !== lot.lotNo ||
      (params.inspectionCode && params.inspectionCode !== item.inspectionCode)) invalid('检验单与首批追踪不匹配');
  return item;
}

export async function createFirstLotTrack(db: Database, actor: TrustedQmsActor, raw: Params) {
  const input = parse(createTrack, raw);
  return withQmsTransaction(db, async tx => {
    let capa;
    if (input.capaId || input.capaCode) {
      [capa] = await execSql(db, `SELECT id,capa_code,part_code,linked_ecn_code FROM qms_capa
        WHERE ${input.capaId ? 'id' : 'capa_code'}=$1 FOR SHARE`, [input.capaId ?? input.capaCode], tx);
      if (!capa || (input.capaCode && input.capaCode !== capa.capa_code) ||
          (capa.part_code && capa.part_code !== input.partCode) || capa.linked_ecn_code !== input.ecnCode) {
        invalid('关联 CAPA 的物料或 ECN 不匹配');
      }
    }
    const inspection = input.inspectionId || input.inspectionCode
      ? await matchedInspection(db, tx, input, input) : undefined;
    const timestamps = await insertTimestamps(db, 'qms_ecn_first_lot_tracks', tx);
    const [row] = await execSql(db, `INSERT INTO qms_ecn_first_lot_tracks
      (track_code,ecn_code,capa_id,capa_code,part_code,lot_no,inspection_id,inspection_code,verdict,notes${timestamps.columns})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9${timestamps.values}) RETURNING *`,
    [input.trackCode ?? newCode('LOT'), input.ecnCode, capa?.id ?? null, capa?.capa_code ?? null,
      input.partCode, input.lotNo, inspection?.id ?? null, inspection?.inspectionCode ?? null, input.notes], tx);
    const item = record<QmsFirstLotTrack>(row);
    await audit(db, tx, actor, 'qms_ecn_first_lot_tracks', item.trackCode, '登记首批追踪', { ...item });
    return item;
  });
}

export async function verifyFirstLotTrack(db: Database, actor: TrustedQmsActor, raw: Params) {
  const id = parse(positiveId, raw.id ?? raw.trackId);
  return withQmsTransaction(db, async tx => {
    const [existing] = await execSql(db, 'SELECT * FROM qms_ecn_first_lot_tracks WHERE id=$1 FOR UPDATE', [id], tx);
    const before = record<QmsFirstLotTrack>(existing);
    if (before.verdict !== 'pending') throw new QmsAccessError('ALREADY_VERIFIED', 409, '首批已验证');
    checkVersion(before.rowVersion, parse(positiveId.optional(), raw.expectedVersion ?? raw.rowVersion));
    const inspection = await matchedInspection(db, tx, before, {
      inspectionId: raw.inspectionId ?? before.inspectionId ?? undefined,
      inspectionCode: raw.inspectionCode ?? before.inspectionCode,
    });
    if (before.inspectionId && before.inspectionId !== inspection.id) invalid('不可更换关联检验单');
    const rate = percentage(inspection.sampleQty - inspection.defectQty, inspection.sampleQty);
    const [row] = await execSql(db, `UPDATE qms_ecn_first_lot_tracks SET inspection_id=$2,inspection_code=$3,
      pass_rate_pct=$4,verdict=$5,verified_by=$6,verified_at=NOW(),notes=$7,row_version=row_version+1 WHERE id=$1 RETURNING *`,
    [id, inspection.id, inspection.inspectionCode, rate, inspection.verdict === 'pass' ? 'passed' : 'failed',
      actor.displayName, parse(text(2000), raw.notes ?? before.notes)], tx);
    const item = record<QmsFirstLotTrack>(row);
    await audit(db, tx, actor, 'qms_ecn_first_lot_tracks', item.trackCode, '验证首批', { ...item }, { ...before });
    return item;
  });
}
