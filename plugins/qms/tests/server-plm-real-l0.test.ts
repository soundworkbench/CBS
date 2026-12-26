import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createQmsActions } from '../src/server/actions';
import { hostPlmBridge } from '../src/server/plm-bridge';
import type { QmsCapaRecord, QmsNcrRecord } from '../src/shared/types';
import { createHost } from './helpers/real-plm-bridge';

const host = createHost();
const { pg, plm, call, calls } = host;
const partCode = 'EX-CASE-01';
const linkedEcnCode = 'ECN-2026-001';

async function pendingClosure(capaCode: string) {
  const { item } = await call<{ item: QmsCapaRecord }>('createCapa', {
    capaCode, partCode, title: '工艺纠正', occurrenceCause: '定位偏移', permanentActions: '更新工装',
    effectivenessNote: '复检合格', requiresEcn: true, linkedEcnCode, linkedEcnStatus: 'released',
  }, 201);
  return { capaId: item.id, expectedVersion: item.rowVersion };
}

describe('P0-R13 同宿主 QMS 和 PLM 桥', () => {
  beforeAll(async () => {
    await host.start();
    host.parts.push({ sap_code: partCode, name: '防爆外壳' });
  }, 20_000);
  afterAll(host.close);

  it.each(['plmWorkbench', 'rdWorkbench'] as const)('通过 %s 调用真实物料画像和 BOM 权限检查', async resource => {
    const app = host.resource(resource);
    const api = createQmsActions(host.db, ctx => hostPlmBridge(app, ctx));
    expect(await call('lookupPartPlmContext', { partCode }, 200, 2, api)).toMatchObject({
      exProof: true, evidence: expect.arrayContaining(['物料名称:防爆外壳']), bomUnavailable: true, affectedProducts: [],
    });
    expect(calls.slice(-2)).toMatchObject([
      { resource, action: 'qmsPartSafetyProfile', status: 200, body: { data: { sapCode: partCode, isExProof: true } } },
      { resource, action: 'plmWhereUsed', status: 403, body: { error: { code: 'BOM_READ_DENIED' } } },
    ]);
  });

  it('PLM 创建 ECR 后 QMS 审计失败，重试按 CAPA 编号复用原单并拒绝旧版本', async () => {
    const { item: ncr } = await call<{ item: QmsNcrRecord }>('createNcr', { partCode, title: '外壳变形' }, 201, 2);
    const { capa } = await call<{ capa: QmsCapaRecord }>('escalateNcrToCapa', { ncrId: ncr.id }, 201, 2);
    expect(capa).toMatchObject({ sourceNcrId: ncr.id, sourceNcrCode: ncr.ncrCode, partCode, rowVersion: 1 });
    const input = { capaId: capa.id, expectedVersion: 1 };
    const ecrRows = async () => (await plm.query<{ data: { ecr_no: string } }>(
      "SELECT data FROM host_records WHERE collection='rd_plm_ecrs'")).rows;
    await pg.exec(`ALTER TABLE qms_audit_logs ADD CONSTRAINT reject_link
      CHECK (NOT (after_json ? 'linkedEcrNo'))`);
    try {
      expect(await call('launchCapaEcr', input, 500, 2)).toMatchObject({ error: { code: 'INTERNAL_ERROR' } });
    } finally {
      await pg.exec('ALTER TABLE qms_audit_logs DROP CONSTRAINT reject_link');
    }
    const saved = await ecrRows();
    expect(saved).toMatchObject([{ data: {
      external_table_key: 'qms_capa', external_record_id: capa.capaCode, target_materials_json: [partCode],
      eval_note: expect.stringContaining(ncr.ncrCode), ecr_no: expect.stringMatching(/^ECR-/),
    } }]);
    const ecrNo = saved[0].data.ecr_no;
    expect((await pg.query('SELECT linked_ecr_no,row_version FROM qms_capa WHERE id=$1', [capa.id])).rows)
      .toEqual([{ linked_ecr_no: '', row_version: 1 }]);
    expect(await call('launchCapaEcr', input, 200, 2)).toMatchObject({
      item: { id: capa.id, linkedEcrNo: ecrNo, rowVersion: 2 },
    });
    expect(await call('launchCapaEcr', input, 409, 2)).toMatchObject({ error: { code: 'VERSION_CONFLICT' } });
    expect(calls.filter(c => c.action === 'qmsCapaCreateEcr')).toMatchObject([
      { status: 201, body: { data: { idempotencyKey: capa.capaCode, created: true, idempotent: false } } },
      { status: 200, body: { data: { idempotencyKey: capa.capaCode, created: false, idempotent: true } } },
    ]);
    expect(await ecrRows()).toEqual(saved);
    expect((await pg.query("SELECT id FROM qms_audit_logs WHERE after_json->>'linkedEcrNo'=$1", [ecrNo])).rows)
      .toHaveLength(1);
  });

  it('相似 ECN 已生效不能代替本号，本号生效后仅结案一次', async () => {
    const exact = { ecn_no: linkedEcnCode, status: '审批中' };
    host.ecns.push({ ecn_no: 'ECN-2026-0010', status: '已生效' }, exact);
    const input = await pendingClosure('CAPA-EXACT');
    expect(await call('closeCapa', input, 409)).toMatchObject({ error: { code: 'ECN_NOT_RELEASED' } });
    expect(calls.at(-1)).toMatchObject({ action: 'plmEcns', body: { data: { items: [
      { id: 'ECN-2026-0010', status: '已生效' }, { id: linkedEcnCode, status: '审批中' },
    ] } } });
    exact.status = '已生效';
    expect(await call('closeCapa', input)).toMatchObject({ item: { status: 'closed', rowVersion: 2 } });
    expect(await call('closeCapa', { ...input, expectedVersion: 2 }, 409))
      .toMatchObject({ error: { code: 'ALREADY_CLOSED' } });
    expect(await call('listDecisionProofs', { subjectCode: 'CAPA-EXACT' })).toMatchObject({
      total: 1, items: [{ checksJson: { liveCheck: true, ecnReleased: true } }],
    });
  });

  it.each([500, 503])('有桥但实时查询失败时不按本地已发布状态放行 (%i)', async status => {
    const input = await pendingClosure('CAPA-FAIL-' + status);
    const api = createQmsActions(host.db, ctx => {
      if (status === 503) return hostPlmBridge({ resourceManager: {
        isDefined: () => true, getAction: () => undefined,
      } } as unknown as Parameters<typeof hostPlmBridge>[0], ctx);
      return async () => { throw new Error('PLM 查询中断'); };
    });
    expect(await call('closeCapa', input, status, 1, api)).toMatchObject({
      error: { code: status === 503 ? 'PLM_BRIDGE_UNAVAILABLE' : 'INTERNAL_ERROR' },
    });
    expect((await pg.query('SELECT status,row_version FROM qms_capa WHERE id=$1', [input.capaId])).rows)
      .toEqual([{ status: 'open', row_version: 1 }]);
  });

  it('批次 0 无桥时仍可依据本地 released 结案', async () => {
    // 批次 0 兼容分支，待 2A G16 收紧。
    const api = createQmsActions(host.db, ctx => hostPlmBridge(host.resource(null), ctx));
    expect(await call('closeCapa', await pendingClosure('CAPA-LOCAL'), 200, 1, api))
      .toMatchObject({ item: { status: 'closed' } });
    expect(await call('listDecisionProofs', { subjectCode: 'CAPA-LOCAL' })).toMatchObject({
      total: 1, items: [{ checksJson: { liveCheck: false } }],
    });
  });

  it('保留旧会话角色时，撤销数据库授权的下一次跨台调用立即拒绝', async () => {
    const profile = () => host.bridge(2)('qmsPartSafetyProfile', { sapCode: partCode });
    await expect(profile()).resolves.toMatchObject({ isExProof: true });
    host.grants[2] = 'member';
    try {
      await expect(profile()).rejects.toMatchObject({ status: 403, code: 'PLM_FORBIDDEN' });
      expect(calls.at(-1)).toMatchObject({ action: 'qmsPartSafetyProfile', status: 403 });
    } finally {
      host.grants[2] = 'qms_qe';
    }
  });
});
