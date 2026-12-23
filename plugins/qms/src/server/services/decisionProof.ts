import { createHash } from 'node:crypto';
import type { Database } from '@nocobase/database';
import { z } from 'zod';
import { canonicalizeJson } from '../../shared/canonicalizeJson';
import {
  QMS_DECISION_TYPE_LABELS, QMS_DECISION_TYPES, QMS_RULE_VERSION, QMS_TRUST_LEVELS,
  type QmsDecisionProof, type QmsProofVerification,
} from '../../shared/inspection';
import type { TrustedQmsActor } from '../access-control';
import { execSql } from '../db';
import { insertTimestamps } from '../timestamps';
import { audit, code, listRecords, newCode, parse, positiveId, record, type Params } from './inspectionDb';

export { canonicalizeJson };

/** Version of each platform configuration behind a decision, keyed by namespace/module. 0 is the built-in default. */
export type ConfigVersions = Readonly<Record<string, number>>;

type ProofPayload = Omit<QmsDecisionProof, 'id' | 'canonicalSha256'>;

// The generated database key and digest are the only fields outside the signed payload.
export function computeProofSha256(proof: ProofPayload | QmsDecisionProof): string {
  const { id, canonicalSha256, ...payload } = proof as QmsDecisionProof;
  return createHash('sha256').update(canonicalizeJson(payload), 'utf8').digest('hex');
}

export function verifyProofRecord(proof: QmsDecisionProof): QmsProofVerification {
  const { canonicalSha256: expectedSha256, ruleVersion, trustLevel } = proof;
  const actualSha256 = computeProofSha256(proof);
  return { valid: expectedSha256 === actualSha256, expectedSha256, actualSha256, ruleVersion, trustLevel };
}

export async function issueDecisionProof(
  db: Database, tx: unknown, actor: TrustedQmsActor,
  decision: Omit<ProofPayload, 'issuedBy' | 'issuedAt' | 'ruleVersion' | 'proofCode'>,
  configVersion?: ConfigVersions,
) {
  const payload: ProofPayload = {
    ...decision, checksJson: configVersion ? { ...decision.checksJson, configVersion } : decision.checksJson,
    proofCode: newCode('PRF'), ruleVersion: QMS_RULE_VERSION,
    issuedBy: actor.displayName, issuedAt: new Date().toISOString(),
  };
  const hash = computeProofSha256(payload);
  const timestamps = await insertTimestamps(db, 'qms_decision_proofs', tx);
  const [row] = await execSql(db, `INSERT INTO qms_decision_proofs
    (proof_code, decision_type, subject_type, subject_id, subject_code, rule_version, trust_level, verdict,
     input_snapshot_json, checks_json, canonical_sha256, issued_by, issued_at${timestamps.columns})
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13${timestamps.values}) RETURNING *`,
  [payload.proofCode, payload.decisionType, payload.subjectType, payload.subjectId, payload.subjectCode,
    payload.ruleVersion, payload.trustLevel, payload.verdict, JSON.stringify(payload.inputSnapshotJson),
    JSON.stringify(payload.checksJson), hash, payload.issuedBy, payload.issuedAt], tx);
  const proof = record<QmsDecisionProof>(row);
  await audit(db, tx, actor, 'qms_decision_proofs', proof.proofCode, '签发裁决凭证', {
    decisionType: proof.decisionType, subjectCode: proof.subjectCode, verdict: proof.verdict, canonicalSha256: hash,
  });
  return proof;
}

export function listDecisionProofs(db: Database, query: Params) {
  return listRecords<QmsDecisionProof>(db, 'qms_decision_proofs', query, {
    decisionType: z.enum(QMS_DECISION_TYPES), trustLevel: z.enum(QMS_TRUST_LEVELS),
    subjectType: code(), subjectCode: code(), subjectId: positiveId, proofCode: code(),
  }, {
    columns: ['proof_code', 'subject_code', 'issued_by'],
    labels: { column: 'decision_type', values: QMS_DECISION_TYPE_LABELS },
  });
}

export async function getDecisionProof(db: Database, query: Params) {
  const id = query.id ?? query.proofId;
  const [row] = id !== undefined
    ? await execSql(db, 'SELECT * FROM qms_decision_proofs WHERE id = $1', [parse(positiveId, id)])
    : await execSql(db, 'SELECT * FROM qms_decision_proofs WHERE proof_code = $1', [parse(code(), query.proofCode)]);
  return record<QmsDecisionProof>(row);
}

export async function verifyDecisionProof(db: Database, query: Params) {
  return verifyProofRecord(await getDecisionProof(db, query));
}
