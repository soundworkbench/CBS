import type { AccountStore } from '../../account-store';

const indexes = {
  pk_crm_ds_samples: 'id',
  idx_crm_ds_sample_deal: 'deal_id, status',
  idx_crm_ds_sample_due: 'status, expected_return_date',
};

export async function ensureSamples({ transact, run }: AccountStore) {
  await transact(async tx => {
    await run(`CREATE TABLE IF NOT EXISTS crm_deal_samples (
      id bigserial CONSTRAINT pk_crm_ds_samples PRIMARY KEY,
      deal_id bigint NOT NULL REFERENCES crm_deals(id),
      kind text NOT NULL CHECK (kind IN ('loan','demo')),
      model varchar(120) NOT NULL, quantity integer NOT NULL CHECK (quantity > 0),
      assignee_id bigint NOT NULL, loan_date date, expected_return_date date,
      demo_date date, demonstrated_at timestamptz, returned_at timestamptz, report_id uuid,
      status text NOT NULL CHECK (status IN ('loaned','demonstrated','overdue','returned')),
      version integer NOT NULL DEFAULT 1, schedule_version integer NOT NULL DEFAULT 1,
      created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
      CHECK ((kind='loan' AND loan_date IS NOT NULL AND expected_return_date IS NOT NULL
        AND expected_return_date >= loan_date) OR (kind='demo' AND loan_date IS NULL
        AND expected_return_date IS NULL AND status='demonstrated')),
      CHECK ((status='returned') = (returned_at IS NOT NULL)),
      CHECK ((demo_date IS NULL) = (demonstrated_at IS NULL))
    )`, [], tx);
    await run('CREATE INDEX IF NOT EXISTS idx_crm_ds_sample_deal ON crm_deal_samples (deal_id, status)', [], tx);
    await run('CREATE INDEX IF NOT EXISTS idx_crm_ds_sample_due ON crm_deal_samples (status, expected_return_date)', [], tx);
    const actual = await run(`SELECT c.relname, i.indisprimary, i.indisunique, pg_get_indexdef(c.oid) AS definition
      FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
      WHERE i.indrelid='crm_deal_samples'::regclass AND i.indisvalid AND i.indisready
      AND i.indpred IS NULL AND i.indexprs IS NULL`, [], tx);
    for (const [name, columns] of Object.entries(indexes)) {
      const index = actual.find(row => row.relname === name);
      const primary = name === 'pk_crm_ds_samples';
      if (!index || index.indisprimary !== primary || index.indisunique !== primary ||
          !String(index.definition).endsWith(' USING btree (' + columns + ')')) {
        throw new Error('INVALID_SAMPLE_INDEX ' + name);
      }
    }
  });
}
