import type { Database } from '@nocobase/database';
import { describe, expect, it, vi } from 'vitest';
import { diffBomBaselines } from '../src/server/plm/baseline-service';
import { getBom } from '../src/server/plm/bom-service';

vi.mock('../src/server/plm/bom-service', () => ({ getBom: vi.fn() }));

function baselineDb(from: object[], to: object[], targetScope: object = {}, fromScope: object = {}) {
  const baseline = {
    product_id: 'BOM-QA',
    bom_key: 'BOM-QA',
    plant: '1000',
    material: 'SAP-QA',
    name: '核验基线',
  };
  const findOne = vi.fn()
    .mockResolvedValueOnce({ ...baseline, ...fromScope, baseline_no: 'BL-FROM', snapshot_json: from })
    .mockResolvedValueOnce({ ...baseline, ...targetScope, baseline_no: 'BL-TO', snapshot_json: to });
  return { getCollection: () => ({ model: { findOne } }) } as unknown as Database;
}

function row(qty: number, itemNo?: string) {
  return { parentSap: 'SAP-PARENT', sap: 'SAP-CHILD', lvl: 1, qty, itemNo, unit: 'PCS', rev: 'A.1' };
}

describe('baseline line identities', () => {
  it('reports duplicate child codes independently by item number when reordered', async () => {
    const db = baselineDb([row(1, '0010'), row(2, '0020')], [row(4, '0020'), row(3, '0010')]);
    const diff = await diffBomBaselines(db, 'BL-FROM', 'BL-TO');
    expect(diff.counts).toMatchObject({ total: 2, added: 0, removed: 0, qtyChanged: 2 });
    expect(diff.rows).toMatchObject([
      { itemNo: '0020', fromQty: 2, toQty: 4 },
      { itemNo: '0010', fromQty: 1, toQty: 3 },
    ]);
  });

  it('matches legacy rows missing item numbers to current rows by occurrence', async () => {
    const db = baselineDb([row(1), row(2)], [row(1, '0010'), row(4, '0020'), row(1, '0030')]);
    const diff = await diffBomBaselines(db, 'BL-FROM', 'BL-TO');
    expect(diff.counts).toMatchObject({ total: 3, added: 1, removed: 0, qtyChanged: 1, same: 1 });
    expect(diff.rows).toMatchObject([
      { status: 'same', itemNo: '0010' },
      { status: 'qty_changed', itemNo: '0020', fromQty: 2, toQty: 4 },
      { status: 'added', itemNo: '0030' },
    ]);
  });

  it('keeps the child matched to its numbered assembly when another occurrence is removed', async () => {
    const branch = (itemNo: string) => ({ ...row(1, itemNo), sap: 'SAP-SUB' });
    const child = (qty: number) => ({ ...row(qty, '0010'), lvl: 2, parentSap: 'SAP-SUB' });
    const db = baselineDb([branch('0010'), child(1), branch('0020'), child(3)], [branch('0020'), child(3)]);
    const diff = await diffBomBaselines(db, 'BL-FROM', 'BL-TO');
    expect(diff.counts).toMatchObject({ total: 4, removed: 2, qtyChanged: 0, same: 2 });
    expect(diff.rows.filter((item) => item.sap === 'SAP-CHILD')).toMatchObject([
      { status: 'same', parentPath: ['SAP-SUB / 0020'], fromQty: 3, toQty: 3 },
      { status: 'removed', parentPath: ['SAP-SUB / 0010'], fromQty: 1 },
    ]);
  });

  it.each([{ plant: '2000' }, { bom_key: 'OTHER' }, { product_id: 'OTHER' }])(
    'rejects comparisons across baseline scope %o', async (targetScope) => {
      await expect(diffBomBaselines(baselineDb([], [], targetScope), 'BL-FROM', 'BL-TO'))
        .rejects.toMatchObject({ code: 'BASELINE_SCOPE_MISMATCH' });
    },
  );

  it('rejects a live SAP comparison when a legacy local baseline shares only the material', async () => {
    const db = baselineDb([], [], {}, { product_id: 'SAP-QA', plant: '', bom_key: '' });
    const version = { productName: '核验装配件', baseRev: 'A', draftRev: 'A', feishuProjId: '', sapStatus: '' };
    vi.mocked(getBom).mockResolvedValueOnce({
      bom: { ...version, id: 'BOM-QA', bomKey: 'BOM-QA', plant: '1000', material: 'SAP-QA', rows: [], updatedAt: '' },
      rows: [],
      diffSummary: {
        ...version, productId: 'BOM-QA', rows: [],
        counts: { total: 0, same: 0, added: 0, modified: 0, removed: 0 },
      },
    });
    await expect(diffBomBaselines(db, 'BL-FROM', 'current'))
      .rejects.toMatchObject({ code: 'BASELINE_SCOPE_MISMATCH' });
  });
});
