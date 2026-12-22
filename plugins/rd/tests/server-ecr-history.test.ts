import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import rdPlmEcrsCollection from '../src/server/collections/rd_plm_ecrs';
import {
  createEcr, dispatchEcrNotification, importHistoricalEcrs, listEcrs, signoffEcrReviewNode,
} from '../src/server/plm/ecr-service';
import {
  createEcrMockDb, ACTOR_INIT, ACTOR_DQE, ACTOR_OTHER,
} from './ecr-fixture';

describe('ECR historical imports', () => {
  it('archives 92 records with 91 numbers and skips every unchanged row on reverse replay', async () => {
    const db = createEcrMockDb();
    const departments = ['质量工程', '采购计划', '生产中心', '销售', '声像噪声产品线', '数采产品线', '电声产品线'];
    const records = Array.from({ length: 92 }, (_, i) => ({
      externalTableKey: 'table-a',
      externalRecordId: 'row-' + i,
      ecrNo: String(26000001 + (i % 91)),
      title: '历史变更概要 ' + i,
      beforeChangeDesc: '型号 DEMO-' + i + ' 的原方案',
      afterChangePlan: '修订说明 ' + i,
      notifyDepartments: departments,
    }));
    const first = await importHistoricalEcrs(db, { records }, ACTOR_INIT, Date.UTC(2026, 0, 1));
    expect(first).toMatchObject({ created: 92, updated: 0, skipped: 0, externalNotificationsSent: 0 });
    expect(new Set(first.items.map(e => e.ecrNo)).size).toBe(92);
    expect(new Set(first.items.map(e => e.originalEcrNo)).size).toBe(91);
    expect(first.items.every(e => e.isHistoricalImport && e.status === 'notified_archived' &&
      e.notifyStatus === 'notified' && !e.reviewNodes?.length && e.productModel === null)).toBe(true);
    const pair = await listEcrs(db, { q: records[0].ecrNo }, {});
    expect(pair.autoNotifyEnabled).toBe(false);
    expect(pair.total).toBe(2);
    expect(pair.items.map(e => e.title)).toEqual([records[0].title, records[91].title]);
    expect((await listEcrs(db, { q: 'demo-91' })).items).toEqual([pair.items[1]]);

    const update = vi.spyOn(db.getCollection('rd_plm_ecrs').model, 'update');
    const replay = await importHistoricalEcrs(db, { records: [...records].reverse() }, ACTOR_OTHER, Date.UTC(2026, 4, 3));
    expect(replay).toMatchObject({ created: 0, updated: 0, skipped: 92, externalNotificationsSent: 0 });
    expect(update).not.toHaveBeenCalled();
    expect(replay.items).toEqual([...first.items].reverse());
    expect((await listEcrs(db)).total).toBe(92);

    const env = { RD_ECN_AUTO_NOTIFY_ENABLED: 'true' };
    for (const ecr of pair.items) {
      for (const mode of ['dry_run', 'mark_notified']) {
        const result = await dispatchEcrNotification(db, { ecrNo: ecr.ecrNo, mode }, ACTOR_INIT, { env });
        expect(result).toMatchObject({ autoNotifyEnabled: true, externalSent: false, blockedBySafetySwitch: true });
        expect(result.preview.departmentMappings.map(d => d.department)).toEqual(departments);
        expect(result.preview.departmentMappings.every(d => d.deliveryMode === 'live_disabled')).toBe(true);
        expect(result.preview.feishuCard.title).toContain(ecr.title);
        expect(result.preview.deepLink).toContain(ecr.ecrNo);
      }
    }
    expect(update).not.toHaveBeenCalled();
  });

  it('isolates identical record IDs across tables and only updates the matching source', async () => {
    const db = createEcrMockDb();
    const record = { externalRecordId: 'same', ecrNo: '26001234', title: '来源一' };
    const importFrom = (externalTableKey: string, title: string) =>
      importHistoricalEcrs(db, { externalTableKey, records: [{ ...record, title }] }, ACTOR_INIT);
    const a = await importFrom('table-a', '来源一');
    const b = await importFrom('table-b', '来源二');
    expect(a.created).toBe(1);
    expect(b.created).toBe(1);
    expect(b.items[0].ecrNo).not.toBe(a.items[0].ecrNo);
    const change = await importFrom('table-b', '修订二');
    expect(change).toMatchObject({ created: 0, updated: 1, items: [{ id: b.items[0].id, title: '修订二' }] });
    expect((await importFrom('table-a', '来源一')).items).toEqual(a.items);
    expect((await importFrom('table-b', '修订二')).skipped).toBe(1);
    expect((await listEcrs(db)).total).toBe(2);
  });

  it('upgrades populated PostgreSQL columns and imports duplicates under both unique indexes', async () => {
    const pg = new PGlite();
    try {
      const schema = rdPlmEcrsCollection as any;
      const index = schema.indexes.find((i: any) => i.unique && i.fields.join(',') === 'external_table_key,external_record_id');
      expect(index).toBeDefined();
      await pg.exec(`
        CREATE TABLE rd_plm_ecrs (id serial PRIMARY KEY, ecr_no text UNIQUE NOT NULL, external_record_id text, payload jsonb);
        INSERT INTO rd_plm_ecrs (ecr_no) VALUES ('OLD-1'), ('OLD-2');
        ALTER TABLE rd_plm_ecrs ADD COLUMN external_table_key text, ADD COLUMN original_ecr_no text;
        CREATE UNIQUE INDEX source_key ON rd_plm_ecrs (${index.fields.join(',')});
      `);
      const model = {
        findAll: async ({ transaction }: any) => (await transaction.query(
          'SELECT id, ecr_no, payload FROM rd_plm_ecrs ORDER BY id',
        )).rows.map(({ id, ecr_no, payload }: any) => ({ id, ecr_no, ...payload })),
        create: async (row: any, { transaction }: any) => {
          const result = await transaction.query(
            `INSERT INTO rd_plm_ecrs (ecr_no, external_table_key, external_record_id, original_ecr_no, payload)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [row.ecr_no, row.external_table_key, row.external_record_id, row.original_ecr_no, JSON.stringify(row)],
          );
          return { ...row, id: result.rows[0].id };
        },
      };
      const db = {
        getCollection: () => ({ model }),
        sequelize: {
          getDialect: () => 'postgres',
          transaction: pg.transaction.bind(pg),
          query: (sql: string, { transaction }: any) => transaction.query(sql),
        },
      } as any;
      const records = ['one', 'two'].map(id => ({
        externalTableKey: 'sample', externalRecordId: id, ecrNo: '26000001', title: '变更 ' + id,
      }));
      expect((await importHistoricalEcrs(db, { records }, ACTOR_INIT)).created).toBe(2);
      expect((await importHistoricalEcrs(db, { records }, ACTOR_INIT)).skipped).toBe(2);
      expect((await pg.query('SELECT ecr_no, original_ecr_no FROM rd_plm_ecrs ORDER BY id')).rows).toEqual([
        { ecr_no: 'OLD-1', original_ecr_no: null },
        { ecr_no: 'OLD-2', original_ecr_no: null },
        { ecr_no: '26000001', original_ecr_no: '26000001' },
        { ecr_no: '26000001-H2', original_ecr_no: '26000001' },
      ]);
    } finally {
      await pg.close();
    }
  });

  it('imports 2026 historical ECRs idempotently, marks isHistoricalImport=true, skips review todo, and sends zero external notifications', async () => {
    const db = createEcrMockDb();
    const payload = {
      records: [
        {
          externalRecordId: 'HIST-2026-0001',
          ecrNo: 'ECR-2026-0001',
          title: '2026 历史归档变更单 A',
          applicant: '历史工程师',
          applyDate: '2026-01-15',
          productModel: 'SW-100',
          targetMaterials: '5010000001, 5010000002',
          rohsCompliant: true,
        },
      ],
    };

    const first = await importHistoricalEcrs(db, payload, ACTOR_INIT);
    expect(first.created).toBe(1);
    expect(first.updated).toBe(0);
    expect(first.externalNotificationsSent).toBe(0);
    expect(first.items[0]!.isHistoricalImport).toBe(true);
    expect(first.items[0]!.status).toBe('notified_archived');
    expect(first.items[0]!.notifyStatus).toBe('notified');

    // Re-importing same externalRecordId must upsert idempotently without duplicating rows
    const second = await importHistoricalEcrs(
      db,
      {
        records: [
          {
            ...payload.records[0]!,
            title: '2026 历史归档变更单 A（幂等更新）',
          },
        ],
      },
      ACTOR_INIT,
    );
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    expect(second.externalNotificationsSent).toBe(0);

    const all = await listEcrs(db);
    expect(all.total).toBe(1);
    expect(all.items[0]!.title).toBe('2026 历史归档变更单 A（幂等更新）');

    // Historical imports cannot be signed off
    await expect(
      signoffEcrReviewNode(
        db,
        { ecrNo: 'ECR-2026-0001', nodeId: 'any', decision: 'approved' },
        ACTOR_DQE,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'HISTORICAL_IMPORT_READONLY' });

    // Importing a new external record with the same ecrNo as a live in_review ECR MUST be rejected (409) and leave live ECR intact
    const liveEcr = await createEcr(
      db,
      {
        formMode: 'jl_qa_005',
        title: '在审现网变更单（禁止被历史导入覆盖）',
        targetMaterials: ['5021000088'],
        reviewNodes: [
          { nodeId: 'live_dqe', role: 'dqe', assigneeName: ACTOR_DQE.name, assigneeUserId: ACTOR_DQE.userId },
        ],
        submitImmediately: true,
      },
      ACTOR_INIT,
    );
    expect(liveEcr.status).toBe('in_review');

    await expect(
      importHistoricalEcrs(
        db,
        {
          records: [
            {
              externalRecordId: 'HIST-2026-COLLISION',
              ecrNo: liveEcr.ecrNo,
              title: '恶意撞号历史记录',
              targetMaterials: '5010000099',
            },
          ],
        },
        ACTOR_INIT,
      ),
    ).rejects.toMatchObject({ status: 409, code: 'HISTORICAL_IMPORT_CONFLICT' });

    const afterCollision = (await listEcrs(db)).items.find((item) => item.ecrNo === liveEcr.ecrNo);
    expect(afterCollision).toBeDefined();
    expect(afterCollision!.status).toBe('in_review');
    expect(afterCollision!.isHistoricalImport).toBe(false);
    expect(afterCollision!.reviewNodes?.length).toBe(1);
    expect(afterCollision!.reviewNodes?.[0]?.nodeId).toBe('live_dqe');
  });
});
