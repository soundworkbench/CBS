import { complianceDefinitions } from './compliance';
import { supplierQualityDefinitions } from './supplierQuality';
import { rmaDefinitions } from './rma';
import type { CollectionOptions } from '@nocobase/database';
import {
  QMS_DECISION_TYPES, QMS_FIRST_LOT_VERDICTS, QMS_INSPECTION_MODES, QMS_INSPECTION_STAGES,
  QMS_INSPECTION_VERDICTS, QMS_PRODUCT_LINES, QMS_TRUST_LEVELS,
} from '../../shared/inspection';

const sqlTypes = {
  string: 'VARCHAR(255)', text: 'TEXT', integer: 'INTEGER', bigInt: 'BIGINT', boolean: 'BOOLEAN',
  date: 'TIMESTAMPTZ', jsonb: 'JSONB', double: 'DOUBLE PRECISION',
};
type Field = [name: string, type: keyof typeof sqlTypes, options?: {
  nullable?: boolean; values?: readonly string[]; references?: string; defaultValue?: number;
}];

export type Definition = {
  name: string;
  title: string;
  fields: Field[];
  indexes: { name: string; fields: string[]; unique?: boolean }[];
  checks?: Record<string, string>;
};

const version: Field = ['row_version', 'integer', { defaultValue: 1 }];
const stage: Field = ['stage', 'string', { values: QMS_INSPECTION_STAGES }];
const definitions: Definition[] = [
  {
    name: 'qms_sip_templates', title: '检验规范',
    fields: [
      ['sip_code', 'string'], ['part_code', 'string'], ['part_category', 'string'], stage,
      ['aql_level', 'string'], ['inspection_mode', 'string', { values: QMS_INSPECTION_MODES }],
      ['ex_proof_required', 'boolean'], ['items_json', 'jsonb'],
      ['status', 'string', { values: ['active', 'retired'] }], ['created_by', 'string'], version,
    ],
    indexes: [
      { name: 'uq_qms_sip_code', fields: ['sip_code'], unique: true },
      { name: 'idx_qms_sip_part', fields: ['part_code', 'stage', 'status'] },
    ],
    checks: { chk_qms_sip_ex: "NOT ex_proof_required OR inspection_mode <> 'reduced'" },
  },
  {
    name: 'qms_decision_proofs', title: '裁决凭证',
    fields: [
      ['proof_code', 'string'], ['decision_type', 'string', { values: QMS_DECISION_TYPES }],
      ['subject_type', 'string'], ['subject_id', 'bigInt'], ['subject_code', 'string'],
      ['rule_version', 'string'], ['trust_level', 'string', { values: QMS_TRUST_LEVELS }],
      ['verdict', 'string', { values: ['pass', 'blocked', 'conditional'] }],
      ['input_snapshot_json', 'jsonb'], ['checks_json', 'jsonb'], ['canonical_sha256', 'string'],
      ['issued_by', 'string'], ['issued_at', 'date'],
    ],
    indexes: [
      { name: 'uq_qms_proof_code', fields: ['proof_code'], unique: true },
      { name: 'idx_qms_proof_subject', fields: ['subject_type', 'subject_id'] },
    ],
    checks: { chk_qms_proof_hash: "canonical_sha256 ~ '^[0-9a-f]{64}$'" },
  },
  {
    name: 'qms_inspections', title: '检验单',
    fields: [
      ['inspection_code', 'string'], stage, ['sip_id', 'bigInt', { nullable: true, references: 'qms_sip_templates' }],
      ['part_code', 'string'], ['part_name', 'string'], ['lot_no', 'string'], ['supplier_name', 'string'],
      ['product_line', 'string', { values: QMS_PRODUCT_LINES }], ['sample_qty', 'integer'],
      ['defect_qty', 'integer'], ['defect_category', 'string'], ['measurements_json', 'jsonb'],
      ['verdict', 'string', { values: QMS_INSPECTION_VERDICTS }],
      ['rule_mode', 'string', { values: QMS_INSPECTION_MODES }], ['ex_proof', 'boolean'],
      ['linked_ncr_id', 'bigInt', { nullable: true, references: 'qms_ncr' }],
      ['linked_ncr_code', 'string', { nullable: true }],
      ['proof_id', 'bigInt', { nullable: true, references: 'qms_decision_proofs' }],
      ['proof_code', 'string', { nullable: true }], ['inspector_name', 'string'], ['inspected_at', 'date'], version,
    ],
    indexes: [
      { name: 'uq_qms_insp_code', fields: ['inspection_code'], unique: true },
      { name: 'idx_qms_insp_recent', fields: ['part_code', 'stage', 'inspected_at', 'id'] },
    ],
    checks: {
      chk_qms_insp_qty: 'sample_qty > 0 AND defect_qty BETWEEN 0 AND sample_qty',
      chk_qms_insp_ex: "NOT ex_proof OR rule_mode <> 'reduced'",
    },
  },
  {
    name: 'qms_ecn_first_lot_tracks', title: 'ECN 首批追踪',
    fields: [
      ['track_code', 'string'], ['ecn_code', 'string'],
      ['capa_id', 'bigInt', { nullable: true, references: 'qms_capa' }], ['capa_code', 'string', { nullable: true }],
      ['part_code', 'string'], ['lot_no', 'string'],
      ['inspection_id', 'bigInt', { nullable: true, references: 'qms_inspections' }],
      ['inspection_code', 'string', { nullable: true }], ['pass_rate_pct', 'double', { nullable: true }],
      ['verdict', 'string', { values: QMS_FIRST_LOT_VERDICTS }], ['verified_by', 'string', { nullable: true }],
      ['verified_at', 'date', { nullable: true }], ['notes', 'text'], version,
    ],
    indexes: [
      { name: 'uq_qms_lot_code', fields: ['track_code'], unique: true },
      { name: 'idx_qms_lot_ecn', fields: ['ecn_code', 'part_code'] },
    ],
    checks: { chk_qms_lot_pct: 'pass_rate_pct BETWEEN 0 AND 100' },
  },
  ...rmaDefinitions,
  ...supplierQualityDefinitions,
  ...complianceDefinitions,
];

// Host metadata and PostgreSQL DDL come from the same static, server-owned definitions.
export const inspectionCollections: CollectionOptions[] = definitions.map(({ name, title, indexes, fields }) => ({
  name, title, indexes, createdAt: false, updatedAt: false,
  fields: fields.map(([name, type, options]) => ({
    name, type, allowNull: !!options?.nullable, defaultValue: options?.defaultValue,
  })),
}));
export const inspectionIndexNames = definitions.flatMap(d => d.indexes.map(i => i.name)).concat('uq_qms_cdoc_effective');
export const inspectionConstraintNames = definitions.flatMap(d => Object.keys(d.checks ?? {}));

function column([name, type, options]: Field) {
  let sql = name + ' ' + sqlTypes[type];
  if (!options?.nullable) sql += ' NOT NULL';
  if (options?.defaultValue !== undefined) sql += ' DEFAULT ' + options.defaultValue;
  if (options?.references) sql += ' REFERENCES ' + options.references + '(id)';
  if (options?.values) sql += " CHECK (" + name + " IN ('" + options.values.join("','") + "'))";
  return sql;
}

export const inspectionDdl = definitions.flatMap(({ name, fields, indexes, checks }) => {
  const columns = ['id BIGSERIAL PRIMARY KEY', ...fields.map(column)];
  for (const [key, condition] of Object.entries(checks ?? {})) columns.push(`CONSTRAINT ${key} CHECK (${condition})`);
  return [
    `CREATE TABLE IF NOT EXISTS "${name}" (\n  ${columns.join(',\n  ')}\n)`,
    ...indexes.map(i => `CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS "${i.name}" ON "${name}" (${i.fields.join(', ')})`),
  ];
});
inspectionDdl.push(
  "CREATE UNIQUE INDEX IF NOT EXISTS uq_qms_cdoc_effective ON qms_controlled_docs (doc_code) WHERE status='effective'",
  `CREATE OR REPLACE FUNCTION fn_qms_proof_immutable() RETURNS TRIGGER AS $$
   BEGIN
     RAISE EXCEPTION '% is append-only (op=%)', TG_TABLE_NAME, TG_OP USING ERRCODE = '42501';
   END;
   $$ LANGUAGE plpgsql`,
  `DO $$
   BEGIN
     IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'qms_decision_proofs'::regclass
                    AND tgname = 'trg_qms_proof_immutable' AND NOT tgisinternal) THEN
       CREATE TRIGGER trg_qms_proof_immutable BEFORE UPDATE OR DELETE ON qms_decision_proofs
         FOR EACH ROW EXECUTE FUNCTION fn_qms_proof_immutable();
     END IF;
     IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'qms_rma_sync_events'::regclass
                    AND tgname = 'trg_qms_rma_immutable' AND NOT tgisinternal) THEN
       CREATE TRIGGER trg_qms_rma_immutable BEFORE UPDATE OR DELETE ON qms_rma_sync_events
         FOR EACH ROW EXECUTE FUNCTION fn_qms_proof_immutable();
     END IF;
   END $$`,
);
