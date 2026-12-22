import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import type { ExternalPart } from '../src/shared/part-selector';
import { importAsAvlCandidate, importAsNewPartRequest } from '../src/server/part-selector/import-service';
import { approveAvlQualification, createRequirement, updateRequirement } from '../src/server/plm/compliance-service';
import { findExistingPart } from '../src/server/part-selector/workflow-dedup';
import { createPartRequest } from '../src/server/plm/part-requests-service';

// Keep generated request IDs clear of the phone-number redaction pattern.
vi.mock('node:crypto', async (original) => {
  let sequence = 0;
  return {
    ...await original<typeof import('node:crypto')>(),
    randomUUID: () => `abcdefab-cdef-4abc-8def-abcdef${(++sequence).toString(16).padStart(6, '0')}`,
  };
});

type Row = Record<string, unknown>;

const EXTERNAL: ExternalPart = {
  source: 'external', provider: 'mouser', externalPartNo: 'M-100', mpn: 'DEV-42',
  manufacturer: 'Murata', packageCode: '0603', lifecycle: 'Active', description: '',
  parameters: [], publicTierPrices: [], stockQty: null, leadTime: '', datasheetUrl: null,
};
const APPLICANT = { userId: '11', name: '研发工程师' };
const REVIEWER = { userId: '13', name: '质量工程师' };
const NOW = Date.UTC(2026, 11, 11, 1);
const MANUAL_PART = { proposedName: '器件 ＤＥＶ-４２', spec: '封装 0603', productType: 'ROH' };
const MANUAL_AVL = {
  recordType: 'avl_qual', material: 'SAP-42', supplierName: ' mOuSeR ', mpn: ' ｄｅｖ-４２ ',
  title: '二供验证', testResult: 'pass',
};

function fixture() {
  const parts: Row[] = [{ sap_code: 'SAP-42', name: '测试物料', lifecycle: 'WIP', avl_json: [] }];
  const partRequests: Row[] = [];
  const requirements: Row[] = [];
  const locks: Row[] = [];
  const assemblies: Row[] = [];
  const certs: Row[] = [];
  const ecns: Row[] = [];
  const ecrs: Row[] = [];
  const tables: Record<string, Row[]> = {
    rd_plm_parts: parts, rd_plm_part_requests: partRequests, rd_plm_requirements: requirements,
    rd_plm_ecns: ecns, rd_plm_ecrs: ecrs, rd_plm_cad_files: [],
  };
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const db = {
    sequelize: {
      getDialect: () => 'postgres',
      transaction: async (run: (tx: object) => Promise<unknown>) => run(transaction),
      query: vi.fn(async (sql: string, options?: { bind?: Row; transaction?: object }): Promise<[Row[]]> => {
        const bind = options?.bind ?? {};
        if (sql.includes('FROM rd_plm_part_requests request')) {
          return [partRequests.filter((row) => ['draft', 'review', 'pending'].includes(String(row.status)))];
        }
        if (sql.includes('SELECT req_no FROM rd_plm_requirements')) {
          return [requirements.filter((row) =>
            String(row.material).trim() === bind.material
            && String(row.supplier_name).trim().toLowerCase() === bind.supplier
            && String(row.mpn).normalize('NFKC').trim().toUpperCase() === bind.mpn
            && row.req_no !== bind.exclude && !(bind.inactive as string[]).includes(String(row.status)))];
        }
        if (sql.includes('SELECT avl_json')) return [parts.filter((row) => row.sap_code === bind.sapCode)];
        if (sql.includes('SELECT walk.code AS sap_code')) return [[...parts, ...assemblies]];
        if (sql.includes('SELECT parent_sap_code')) return [locks];
        if (sql.includes('SELECT cert_no')) return [certs];
        if (sql.includes('UPDATE rd_plm_part_requests SET external_catalog_json')) {
          partRequests.find((row) => row.request_no === bind.requestNo)!.external_catalog_json = JSON.parse(String(bind.snapshot));
        }
        if (sql.includes('UPDATE rd_plm_requirements SET external_catalog_json')) {
          requirements.find((row) => row.req_no === bind.requestNo)!.external_catalog_json = JSON.parse(String(bind.snapshot));
        }
        return [[]];
      }),
    },
    getCollection(name: string) {
      const rows = tables[name];
      if (!rows) return undefined;
      const matches = (row: Row, options?: { where?: Row }) =>
        Object.entries(options?.where ?? {}).every(([key, value]) => row[key] === value);
      return {
        model: {
          async findAll(options?: { where?: Row }) { return rows.filter((row) => matches(row, options)); },
          async findOne(options: { where: Row }) { return rows.find((row) => matches(row, options)); },
          async create(row: Row, options: { transaction: object }) {
            expect(options.transaction).toBe(transaction);
            rows.push(row);
            return row;
          },
          async update(updates: Row, options: { where: Row; transaction: object }) {
            expect(options.transaction).toBe(transaction);
            for (const row of rows.filter((row) => matches(row, options))) Object.assign(row, updates);
          },
        },
      };
    },
  } as unknown as Database;
  return {
    db, parts, partRequests, requirements, locks, assemblies, certs, ecns, ecrs,
    importPart: () => importAsNewPartRequest(db, EXTERNAL, APPLICANT.userId, NOW, ['mouser']),
    importAvl: () => importAsAvlCandidate(db, EXTERNAL, 'SAP-42', APPLICANT.userId, NOW, ['mouser']),
    manualPart: () => createPartRequest(db, MANUAL_PART, APPLICANT, NOW),
    manualAvl: () => createRequirement(db, MANUAL_AVL, APPLICANT, NOW),
  };
}

describe('shared PLM request and AVL workflow', () => {
  it('checks PostgreSQL masters without relying on ranked hits or partial model matches', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_plm_parts (sap_code text PRIMARY KEY, name text, spec text, mpn text);
        INSERT INTO rd_plm_parts VALUES
          ('A', '运放 LM358DT-X', 'SOIC-8', 'LM358DT-X'),
          ('B', '运放', 'SOIC-8', ' ｌｍ３５８ｄｔ '),
          ('C', '贴片电阻', '10kΩ 1% 0603', NULL),
          ('D', '器件 DEV-42', '封装 0603', NULL);
      `);
      const db = { sequelize: {
        getDialect: () => 'postgres',
        query: async (sql: string, { bind, transaction }: { bind?: unknown[]; transaction: Transaction }) =>
          [(await transaction.query(sql, bind)).rows],
      } } as unknown as Database;
      const check = (proposedName: string, spec: string, approving = false) => pg.transaction(tx =>
        findExistingPart(db, { proposedName, spec }, tx, approving));
      expect(await check('器件', '型号 LM358DT')).toBe('B');
      expect(await check('电阻', '１０ＫΩ，1％ 0603 供方：甲', true)).toBe('C');
      expect(await check('器件', 'MPN: DEV-42')).toBe('D');
      expect(await check('器件 DEV-43', '封装 0603')).toBeNull();
      expect(await check('器件', '型号 LM358D')).toBeNull();
      expect(await check('贴片电阻', '10kΩ 5% 0603')).toBeNull();
    } finally {
      await pg.close();
    }
  });

  it.each(['原厂订货号  DEV-42.', 'MPN = DEV-42...', '型号 DEV-42.'])(
    'matches a manual part number with sentence punctuation in %s',
    async (spec) => {
      const f = fixture();
      await f.manualPart();
      await expect(createPartRequest(f.db, { ...MANUAL_PART, proposedName: '器件', spec }, APPLICANT, NOW))
        .rejects.toMatchObject({ status: 409, code: 'DUPLICATE_PART_REQUEST' });
      expect(f.partRequests).toHaveLength(1);
    },
  );

  it('prioritizes the explicit order number over other identifiers', async () => {
    const f = fixture();
    await f.manualPart();
    await createPartRequest(f.db, { ...MANUAL_PART, spec: '原厂订货号 : DEV-43.' }, APPLICANT, NOW);
    expect(f.partRequests).toHaveLength(2);
  });

  it('blocks the manual new-part entry after a selector request saved the same MPN', async () => {
    const f = fixture();
    const selected = await f.importPart();
    expect(selected.status).toBe('created');
    await expect(f.manualPart()).rejects.toMatchObject({
      status: 409, code: 'DUPLICATE_PART_REQUEST', details: { requestNo: f.partRequests[0].request_no },
    });
    expect(f.partRequests).toHaveLength(1);
    expect(vi.mocked(f.db.sequelize.query).mock.calls.filter(([sql]) =>
      sql === 'LOCK TABLE rd_plm_part_requests IN SHARE ROW EXCLUSIVE MODE')).toHaveLength(2);
  });

  it.each(['draft', 'review', 'pending'])('reuses the manual request in %s when selector submission follows', async (status) => {
    const f = fixture();
    const manual = await f.manualPart();
    f.partRequests[0].status = status;
    await expect(f.importPart()).resolves.toEqual({ status: 'existing_request', requestNo: manual.requestNo });
    expect(f.partRequests).toHaveLength(1);
  });

  it('still creates requests for different manual MPNs sharing engineering values', async () => {
    const f = fixture();
    await f.manualPart();
    await createPartRequest(f.db, { ...MANUAL_PART, proposedName: '器件 DEV-43' }, APPLICANT, NOW);
    expect(f.partRequests).toHaveLength(2);
  });

  it('blocks the manual AVL entry after the selector created the same normalized business key', async () => {
    const f = fixture();
    const selected = await f.importAvl();
    expect(selected.status).toBe('created');
    expect(f.requirements[0].req_no).toMatch(/^AVLQ-EXT-abcdefab-cdef-4abc-8def-abcdef[0-9a-f]{6}$/);
    await expect(f.manualAvl()).rejects.toMatchObject({
      status: 409, code: 'DUPLICATE_AVL_CANDIDATE', details: { reqNo: f.requirements[0].req_no },
    });
    expect(f.requirements).toHaveLength(1);
    expect(vi.mocked(f.db.sequelize.query).mock.calls.filter(([sql]) =>
      sql === 'LOCK TABLE rd_plm_requirements IN SHARE ROW EXCLUSIVE MODE')).toHaveLength(2);
  });

  it('reuses a previous manual AVL and preserves manual requests without supplier API authorization', async () => {
    const f = fixture();
    const manual = await f.manualAvl();
    await expect(f.importAvl()).resolves.toEqual({ status: 'existing_candidate', requestNo: manual.reqNo });
    expect(f.requirements).toHaveLength(1);
  });

  it('blocks a manual update that would move a candidate onto an occupied business key', async () => {
    const f = fixture();
    await f.importAvl();
    const other = await createRequirement(f.db, { ...MANUAL_AVL, mpn: 'DEV-43' }, APPLICANT, NOW);
    await expect(updateRequirement(f.db, { reqNo: other.reqNo, mpn: 'DEV-42' }, NOW)).rejects.toMatchObject({
      status: 409, code: 'DUPLICATE_AVL_CANDIDATE',
    });
    expect(f.requirements[1].mpn).toBe('DEV-43');
  });

  it.each(['explicit lock', 'new certified assembly'])('rechecks a %s added after candidate creation before approval', async (change) => {
    const f = fixture();
    await f.importAvl();
    const candidate = f.requirements[0];
    candidate.test_result = 'pass';
    f.assemblies.push({ sap_code: 'FERT-1', finished_product: true });
    if (change === 'explicit lock') f.locks.push({ parent_sap_code: 'FERT-1', allow_substitute_with_ecr: false });
    else f.certs.push({ material: 'FERT-1', cert_type: 'IECEx', status: 'valid' });
    await expect(approveAvlQualification(f.db, { reqNo: candidate.req_no }, REVIEWER, NOW)).rejects.toMatchObject({
      code: 'EX_SUBSTITUTION_LOCKED', status: 409,
    });
    expect(f.parts[0].avl_json).toEqual([]);
    expect(candidate.status).toBe('in_progress');
  });

  it('requires an approved scoped ECR linked to the active ECN for an exception', async () => {
    const f = fixture();
    const candidate = await f.manualAvl();
    f.assemblies.push({ sap_code: 'FERT-1', finished_product: true }, { sap_code: 'FERT-2', finished_product: true });
    f.locks.push({ parent_sap_code: 'FERT-1', allow_substitute_with_ecr: true });
    f.certs.push({ material: 'FERT-2', cert_type: 'IECEx', status: 'valid' });
    f.ecns.push({
      ecn_no: 'ECN-TEST', status: '评审中', changes_json: [{ sap: 'SAP-42' }], source_ecr_no: 'ECR-TEST',
    });
    f.ecrs.push({
      ecr_no: 'ECR-TEST', status: 'approved', target_materials_json: [],
      affected_products_json: [{ material: 'FERT-1' }],
    });
    const input = { reqNo: candidate.reqNo, ecnNo: 'ECN-TEST' };
    await expect(approveAvlQualification(f.db, input, REVIEWER, NOW)).rejects.toMatchObject({ status: 409 });
    expect(f.parts[0].avl_json).toEqual([]);
    f.ecrs[0].affected_products_json = [{ material: 'FERT-1' }, { material: 'FERT-2' }];
    f.ecrs[0].status = 'converted';
    f.ecrs[0].converted_ecn_no = 'ECN-OTHER';
    await expect(approveAvlQualification(f.db, input, REVIEWER, NOW)).rejects.toMatchObject({ status: 409 });
    f.ecrs[0].converted_ecn_no = 'ECN-TEST';
    await expect(approveAvlQualification(f.db, input, REVIEWER, NOW)).resolves.toMatchObject({ ok: true });
    expect(f.parts[0].avl_json).toMatchObject([{ vendor: 'mOuSeR', status: 'approved' }]);
    expect(f.requirements[0].note).toContain('ECN-TEST');
  });
});
