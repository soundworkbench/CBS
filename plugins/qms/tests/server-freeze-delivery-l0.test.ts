import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createQmsActions } from '../src/server/actions';
import { hostPlmBridge } from '../src/server/plm-bridge';
import { DEFAULT_SCORECARD_RULES } from '../src/shared/runtimeSettings';
import type { QmsDecisionProof, QmsSupplierFreeze, QmsSupplierScorecard } from '../src/shared/types';
import { createHost } from './helpers/real-plm-bridge';

const host = createHost();
const { pg, plm, call } = host;
type Freeze = { item: QmsSupplierFreeze };
const periodKey = '2026-12';

async function configure(version: number) {
  const rules = { ...DEFAULT_SCORECARD_RULES, minSampleLots: version === 1 ? 3 : 4 };
  await pg.query(`INSERT INTO wb_platform_configs VALUES ('qms','supplier_scorecard',$1,$2::jsonb)
    ON CONFLICT (namespace,module) DO UPDATE SET version=excluded.version,payload=excluded.payload`,
  [version, JSON.stringify(rules)]);
}

async function score(supplierName: string) {
  const { items } = await call<{ items: QmsSupplierScorecard[] }>('computeSupplierScorecards', { periodKey, supplierName });
  expect(items).toHaveLength(1);
  return items[0];
}

async function request(key: string) {
  const supplierName = '供应商-' + key;
  await configure(1);
  await pg.query(`INSERT INTO qms_inspections
    (inspection_code,stage,part_code,part_name,lot_no,supplier_name,product_line,sample_qty,defect_qty,
     defect_category,measurements_json,verdict,rule_mode,ex_proof,inspector_name,inspected_at)
    SELECT concat($1::text,n),'iqc','PART-A','组件',n::text,$1,'other',100,0,'','[]','pass','normal',
      false,'检验员','2026-12-10T00:00:00Z' FROM generate_series(1,3) n`, [supplierName]);
  const card = await score(supplierName);
  expect(card).toMatchObject({ lotCount: 3, snapshotJson: { configVersion: 1 } });
  const { item } = await call<Freeze>('createSupplierFreeze', {
    scorecardId: card.id, supplierCode: 'SUP-' + key, partSapCode: 'PART-A',
    targetRiskLevel: 'frozen', freezePreferred: true, reason: '批次质量异常',
  }, 201, 1);
  expect(item).toMatchObject({ status: 'pending', requestedBy: '操作员1', plmSyncStatus: 'pending' });
  return { item, card, decision: { id: item.id, rowVersion: item.rowVersion, decision: 'approved' } };
}

async function risks(key: string) {
  return (await plm.query<{ id: number }>(`SELECT id,supplier_code,risk_level,part_sap_code,active
    FROM rd_plm_supplier_risks WHERE idempotency_key=$1`, [key])).rows;
}

async function lostResponse(key: string) {
  const { item, decision } = await request(key);
  let payload: Record<string, unknown> | undefined;
  let committed: unknown;
  const api = createQmsActions(host.db, ctx => {
    const bridge = hostPlmBridge(host.resource('plmWorkbench'), ctx)!;
    return async (name, params) => {
      const response = await bridge(name, params);
      if (name !== 'qmsUpsertSupplierRisk') return response;
      payload = params;
      committed = response;
      throw new Error('PLM 已写入，响应丢失');
    };
  });
  const { item: approved } = await call<Freeze>('decideSupplierFreeze', decision, 200, 3, api);
  expect(payload).toMatchObject({ idempotencyKey: item.freezeCode, supplierCode: item.supplierCode });
  expect(committed).toMatchObject({ ok: true, idempotent: false, risk: { supplierCode: item.supplierCode } });
  expect(approved).toMatchObject({ status: 'approved', plmSyncStatus: 'deferred', plmRiskId: null, rowVersion: 2 });
  return { approved, payload: payload! };
}

describe('P0-R15 / L0-Q05 供应商冻结交付', () => {
  beforeAll(async () => {
    await host.start();
    await pg.exec(`CREATE TABLE wb_platform_configs(namespace text, module text, version integer,
      payload jsonb, PRIMARY KEY(namespace,module))`);
  }, 20_000);
  afterAll(host.close);

  it('具备审批权限的申请人也不能自批或发送风险', async () => {
    const { item, decision } = await request('SELF');
    expect(await call('decideSupplierFreeze', decision, 403, 1)).toMatchObject({ error: { code: 'FORBIDDEN' } });
    expect(await risks(item.freezeCode)).toEqual([]);
    expect(await call('listSupplierFreezes', { supplierCode: item.supplierCode })).toMatchObject({
      items: [{ status: 'pending', proofId: null, rowVersion: 1 }],
    });
  });

  it('独立审批绑定绩效卡 v1，规则切换和绩效重算不改变已签凭证', async () => {
    const { decision, card, item } = await request('PROOF');
    await configure(2);
    const { item: approved } = await call<Freeze>('decideSupplierFreeze', decision, 200, 3);
    const get = () => call<{ item: QmsDecisionProof }>('getDecisionProof', { id: approved.proofId });
    const { item: proof } = await get();
    expect(proof).toMatchObject({
      subjectCode: item.freezeCode, issuedBy: '操作员3', decisionType: 'supplier_freeze',
      inputSnapshotJson: { requestedBy: '操作员1', scorecardId: card.id },
      checksJson: { decision: 'approved', separateApprover: true, configVersion: { 'qms/supplier_scorecard': 1 } },
    });
    expect(await score(card.supplierName)).toMatchObject({
      id: card.id, grade: 'insufficient_sample', snapshotJson: { configVersion: 2 },
    });
    expect((await get()).item).toEqual(proof);
    expect(await call('verifyDecisionProof', { id: proof.id })).toMatchObject({ valid: true });
  });

  it('响应丢失后本地保留待同步状态，用同一 freezeCode 重放 PLM 只保留原风险', async () => {
    const { approved, payload } = await lostResponse('LOST');
    expect((await pg.query(`SELECT status,plm_sync_status,plm_risk_id FROM qms_supplier_freezes WHERE id=$1`,
      [approved.id])).rows).toEqual([{ status: 'approved', plm_sync_status: 'deferred', plm_risk_id: null }]);
    const saved = await risks(approved.freezeCode);
    expect(saved).toMatchObject([{ supplier_code: approved.supplierCode, risk_level: 'frozen', active: true }]);
    expect(await host.bridge(3)('qmsUpsertSupplierRisk', payload))
      .toMatchObject({ ok: true, idempotent: true, risk: { id: saved[0].id } });
    expect(await risks(approved.freezeCode)).toEqual(saved);
  });

  it('正常送达回写 PLM 风险编号并同步关联绩效卡', async () => {
    const { decision, card, item } = await request('SYNC');
    const { item: approved } = await call<Freeze>('decideSupplierFreeze', decision, 200, 3);
    const rows = await risks(item.freezeCode);
    expect(rows).toMatchObject([{ supplier_code: item.supplierCode, part_sap_code: 'PART-A', risk_level: 'frozen' }]);
    expect(approved).toMatchObject({ status: 'approved', plmSyncStatus: 'synced', plmRiskId: Number(rows[0].id) });
    expect(await call('getSupplierScorecard', { id: card.id })).toMatchObject({
      item: { id: card.id, plmRiskLevel: 'frozen', rowVersion: card.rowVersion + 1 },
    });
  });

  it('批次 0 恢复缺口，待同步记录不能重新裁决且无解冻或重试动作', async () => {
    const { approved } = await lostResponse('GAP');
    // 这里只记录批次 0 的恢复边界，直接重放 PLM 并非 QMS 提供的补偿动作。
    expect(await call('decideSupplierFreeze', {
      id: approved.id, rowVersion: approved.rowVersion, decision: 'approved',
    }, 409, 3)).toMatchObject({ error: { code: 'ALREADY_DECIDED' } });
    expect(host.actions).not.toHaveProperty('releaseSupplierFreeze');
    expect(host.actions).not.toHaveProperty('retrySupplierFreezeSync');
    expect(await risks(approved.freezeCode)).toHaveLength(1);
  });
});
