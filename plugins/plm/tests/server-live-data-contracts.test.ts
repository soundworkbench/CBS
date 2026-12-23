import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAccessControlActions } from '../src/server/access-control/index';
import { createInsightActionsActions } from '../src/server/insight-actions/index';
import { fetchInsightDataSection } from '../src/server/insight-actions/data-api-client';
import { createPartSelectorActions } from '../src/server/part-selector/actions';
import { createExternalProviders } from '../src/server/part-selector/external-providers';
import type { ProviderTransport } from '../src/server/part-selector/provider-transport';
import { createMockAccessDb, makeAccessCtx } from './fixtures/access-control-db';
import { adapterFor, clearShellRegistry } from './fixtures/shell-search';
import { callAction, createMockDb, mockDataApi } from './insight-actions-test-fixtures';

vi.mock('@nocobase/database', () => ({ defineCollection: (collection: unknown) => collection }));

const sapParts = [
  ['FERT', '780010001', '张紧轮组件'],
  ['HALB', '780060001', '周转箱'],
  ['HAWA', '780030001', '杜邦线 2.54mm'],
  ['ROH', '780040001', '前置放大器-KIT71'],
  ['ROH', '780040002', '贴片MCU芯片-STM32H743VGT6-ST'],
  ['HALB', '780060002', 'MEMS光学传感模组'],
  ['ROH', '780040003', '贴片电容 0603'],
].map(([type, code, name]) => ({
  product_type: String(type), sap_code: String(code), name: String(name), mpn: null,
  data_source: 'sap', lifecycle: '已发布', preferred_grade: '优选',
}));

const sensitive = [
  ['大陆手机格式', ['１３９', '００００', '００００'].join('')],
  ['国际电话格式', '+1 (202) 555-0100'],
  ['区号座机格式', '(010) 0000-0000'],
  ['分组电话格式', '202-555-0100'],
  ['个人邮箱格式', 'fixture@example.org'],
  ['证件号格式', ['0000', '0019990101', '000X'].join('')],
  ['飞书开放账号格式', ['ou', 'fixture0'].join('_')],
  ['飞书联合账号格式', ['on', 'fixture0'].join('_')],
  ['十九位人员键格式', '7' + '0'.repeat(18)],
  ['中文联系人字段', '联系人：验收角色'],
  ['英文成员姓名字段', 'employee_name fixture'],
  ['金额', '金额 1250.00'],
  ['采购底价', '采购\u200b底价 ￥18'],
];

interface PartRow {
  sap_code: string;
  name: string;
  spec?: string;
}

function selector(rows: PartRow[]) {
  const query = vi.fn(async (sql: string, options: { bind?: { tokens: string[]; sensitiveEngineeringText: string; sapCodes?: string[] } }) => {
    const bind = options.bind;
    if (sql.includes('FROM matching')) return [rows.filter((row) => bind?.sapCodes?.includes(row.sap_code)), {}];
    if (!sql.includes('AS engineering') || !bind) return [[], {}];
    expect(sql).toMatch(/clean\.text COLLATE "C" !~\* \$sensitiveEngineeringText/u);
    const excluded = new RegExp(bind.sensitiveEngineeringText, 'iu');
    const matches = rows.filter((row) => {
      const searchable = [row.sap_code, ...[row.name, row.spec ?? ''].filter((text) =>
        !excluded.test(text.normalize('NFKC').replaceAll('\u200b', '')))].join(' ').toLowerCase();
      return bind.tokens.every((token) => searchable.includes(token));
    });
    return [matches, {}];
  });
  const db = {
    getCollection: () => ({ model: { findAll: async () => [{ roleName: 'rd_member' }] } }),
    sequelize: { getDialect: () => 'postgres', query, transaction: (fn: (tx: object) => Promise<unknown>) => fn({}) },
  } as unknown as Database;
  const { partSelectorSearch } = createPartSelectorActions(db, { env: {} });
  return async (keyword: string) => {
    const ctx = {
      state: { currentUser: { id: 31 } }, request: { method: 'POST', body: { keyword } },
    } as unknown as ActionContext;
    await partSelectorSearch(ctx, async () => {});
    expect(ctx.status).toBe(200);
    return ctx.body;
  };
}

afterEach(clearShellRegistry);

describe('SAP 合成料类与公司优选库', () => {
  const searchTypes = [
    ['电容', '贴片电容 0603'],
    ['放大器', '前置放大器-KIT71'],
    ['MEMS', 'MEMS光学传感模组'],
    ['STM32', '贴片MCU芯片-STM32H743VGT6-ST'],
  ];

  it.each(searchTypes)('快捷词 %s 保留空 MPN 的 SAP 工程品名', async (keyword, name) => {
    const search = selector(sapParts);
    await expect(search(keyword)).resolves.toMatchObject({
      company: [{ name, mpn: '', preferredGrade: '优选' }], companyTotal: 1, external: [],
    });
  });

  it('保留 FERT、HALB、HAWA、ROH 料类中的中文工程名', async () => {
    const search = selector(sapParts);
    await expect(search('')).resolves.toMatchObject({
      company: sapParts.map(({ sap_code: sapCode, name }) => ({ sapCode, name, mpn: '' })),
      companyTotal: sapParts.length,
    });
  });

  it.each(sensitive)('同时拦截选型与快查中的%s', async (_category, text) => {
    const contaminated = { sap_code: '780040011', name: `带屏蔽层的夹具 ${text}`, spec: text };
    const engineering = { sap_code: '780040012', name: '带屏蔽层的夹具 A', spec: '耐压 24 V' };
    const search = selector([contaminated, engineering]);
    const query = vi.fn(async (sql: string) => sql.includes('FROM rd_plm_parts AS src')
      ? [[contaminated, engineering].map(({ sap_code: code, name }) => ({ code, name })), {}]
      : [[], {}]);
    const shell = adapterFor(query);

    await expect(search(text)).resolves.toMatchObject({ company: [], external: [] });
    await expect(shell(text)).resolves.toEqual([]);
    expect(query).not.toHaveBeenCalled();
    await expect(search('带屏蔽层的夹具')).resolves.toMatchObject({
      company: [{ sapCode: engineering.sap_code, name: engineering.name, description: engineering.spec }], companyTotal: 1,
    });
    await expect(search(contaminated.sap_code)).resolves.toMatchObject({
      company: [{ name: '物料', description: '' }], companyTotal: 1,
    });
    await expect(shell('带屏蔽层的夹具')).resolves.toEqual([{
      id: `rd:part:${engineering.sap_code}`, label: engineering.name, detail: engineering.sap_code,
      path: `/plm/plm?q=${engineering.sap_code}`,
    }]);
  });
});

const firstArticle = 'sample1aaaaaaaaaaaaaaaaaa';
const secondArticle = 'sample2bbbbbbbbbbbbbbbbbb';
const tender = 'overseas:usaspending:CONT_AWD_QA-001';
const product = 'catalog:cn:780040012';
const firstAsOf = '2026-12-09T08:00:00Z';
const nextAsOf = '2026-12-10T08:00:00Z';
const quantities = ['-20 - +50 ℃', '-20 - +70 ℃', '-20℃~+60℃', '+24V', '-3dB', '-40°C to +85°C', '+3.3V~+5V'];

describe('洞察中心 /api/data/v1 结构化数据', () => {
  it.each(quantities)('允许工程规格 %s 与目录复合 ID', async (spec) => {
    const result = await fetchInsightDataSection('products', {}, mockDataApi({
      products: [{ id: product, specs: { operatingLimits: spec } }],
    }));
    expect(result.items).toMatchObject([{ source_id: product }]);
  });

  it('以 updated_since 清除 CUID2 新闻证据并以 cert_codes 生成 P0 合规卡', async () => {
    const db = createMockDb({ userRoles: [{ userId: 31, roleName: 'rd_builder' }] });
    const generate = { user: { id: 31 }, body: { sections: ['news', 'tenders'] } };
    const news = [firstArticle, secondArticle].map((id) => ({
      id, category: 'tech', siteUrl: `/items/${id}`, title: 'MEMS 光学阵列研发进展',
    }));
    const requested = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const cursor = url.searchParams.get('updated_since');
      const asOf = cursor ? nextAsOf : firstAsOf;
      if (url.pathname === '/api/data/v1/news') return Response.json({
        items: cursor ? [{ id: firstArticle, deleted: true, section: 'news', changedAt: asOf }] : news, asOf,
      });
      expect(url.pathname).toBe('/api/data/v1/tenders');
      return Response.json({
        items: cursor ? [] : [{ id: tender, cert_codes: ['ATEX'], region: 'overseas', title: '测试采购需求' }], asOf,
      });
    });
    const actions = createInsightActionsActions(db, { ...mockDataApi({}), fetchImpl: requested });
    const first = await callAction(actions, 'insightRecsGenerate', generate);
    expect(first.status).toBe(200);
    expect(first.body.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ rec_type: 'tech_preresearch', signal_count: 2,
        evidence_json: expect.arrayContaining([expect.objectContaining({ entityId: firstArticle }), expect.objectContaining({ entityId: secondArticle })]) }),
      expect.objectContaining({ rec_type: 'tender_compliance', priority: 'P0',
        evidence_json: [expect.objectContaining({ section: 'tenders', entityId: expect.stringMatching(/^ref:tenders-[a-f0-9]{10}$/u) })] }),
    ]));

    expect(db._tables.get('rd_insight_sync_watermarks').find((row: { section: string }) => row.section === 'tenders'))
      .toMatchObject({ pending_signals_json: [{ source_id: tender, cert_codes: ['ATEX'] }] });

    const second = await callAction(actions, 'insightRecsGenerate', generate);
    expect(second.status).toBe(200);
    expect(requested.mock.calls.map(([input]) => new URL(String(input)).searchParams.get('updated_since')))
      .toEqual([null, null, new Date(firstAsOf).toISOString(), new Date(firstAsOf).toISOString()]);
    expect(second.body.recommendations).toEqual(expect.arrayContaining([
      expect.objectContaining({ rec_type: 'tech_preresearch', signal_count: 1,
        evidence_json: [expect.objectContaining({ entityId: secondArticle })] }),
    ]));
    expect(JSON.stringify(second.body.recommendations)).not.toContain(firstArticle);
  });

  const rejected = [
    '=1+1', '+SUM(A1:A2)', '-SUM(1)', '@SUM(1)', '+A1', '+1+1', '-1 * 2', '+1/2',
    '=CMD|fixture', '+CMD|fixture', '-CMD|fixture', '+1|CMD', '+24V WEBSERVICE(A1)',
    '-1-HYPERLINK(A1)', '-20 - SUM(1,2)', '-20 - HYPERLINK(A1)', '-1-2',
    '-20 - +50%', '-1e-2-3e-4', '-1%%-2', '-20 - +50%%', '-1%/TRUE - 2',
    '\t-3dB', '\r+24V', '\u200b@SUM(1)', '\n-20 - +50 ℃', '-20 - +50 ℃\n',
    ...['HYPERLINK', 'WEBSERVICE', 'IMPORTXML', 'IMPORTDATA', 'IMPORTFEED', 'IMPORTHTML', 'IMPORTRANGE']
      .flatMap((name) => [`=${name}(A1)`, `${name.toLowerCase()} (A1)`]),
    'CMD | fixture', 'PowerShell|fixture', 'MSHTA\t|fixture', 'WSCRIPT |fixture',
  ];

  it('允许带符号的电压值，并拒绝相同格式作为键', async () => {
    const input = { id: product, specs: [{ '+24V': '名义值' }] };
    await expect(fetchInsightDataSection('products', {}, mockDataApi({ products: [input] })))
      .rejects.toMatchObject({ status: 400, code: 'FORMULA_INJECTION_DETECTED' });
  });

  it.each(rejected)('拒绝值或嵌套键中的公式格式 %j', async (formula) => {
    for (const specs of [{ nominal: formula }, { [formula]: '名义值' }]) {
      await expect(fetchInsightDataSection('products', {}, mockDataApi({ products: [{ id: product, specs }] })))
        .rejects.toMatchObject({ status: 400, code: 'FORMULA_INJECTION_DETECTED' });
    }
  });
});

describe('OIDC 用户显示与审计', () => {
  it('允许管理员按中文显示名检索，限制匿名与成员，并在读写审计时剔除姓名', async () => {
    const member = { id: 32, username: 'oidc_demo001abc', nickname: '验收研发角色' };
    const admin = { id: 31, username: 'qa_admin', nickname: '验收管理员' };
    const reason = `项目交接由${member.nickname}处理`;
    const { db, state, models } = createMockAccessDb({
      users: [admin, member],
      rolesUsers: [{ userId: admin.id, roleName: 'rd_builder' }, { userId: member.id, roleName: 'rd_member' }],
      auditLogs: [{ id: 200, event_type: 'role_assigned', actor_user_id: admin.id,
        target_user_id: member.id, reason, created_at: firstAsOf }],
    });
    const actions = createAccessControlActions(db);
    const next = async () => {};
    for (const [user, status] of [[admin, 200], [member, 403], [null, 401]] as const) {
      const ctx = makeAccessCtx(db, { user, query: { search: '研发角色' } });
      await actions.accessMembersList(ctx, next);
      expect(ctx.status).toBe(status);
      if (status === 200) expect(ctx.body).toMatchObject({ data: { items: [
        { userId: String(member.id), displayName: member.nickname, username: member.username },
      ] } });
      else expect(JSON.stringify(ctx.body)).not.toContain(member.nickname);
    }

    const write = makeAccessCtx(db, { user: admin, body: { userId: member.id, roles: ['rd_viewer'], reason } });
    await actions.accessMemberRolesUpdate(write, next);
    expect(write.status).toBe(400);
    expect(write.body).toMatchObject({ code: 'PII_FORBIDDEN' });
    expect(models.auditModel.create).not.toHaveBeenCalled();
    expect(state.rolesUsers[1].roleName).toBe('rd_member');

    const read = makeAccessCtx(db, { user: admin });
    await actions.accessAuditLogsList(read, next);
    expect(read.status).toBe(200);
    expect(read.body).toMatchObject({ data: { items: [{ reason: '项目交接由[已脱敏]处理' }] } });
    expect(JSON.stringify(read.body)).not.toContain(member.nickname);
    expect(state.auditLogs[0].reason).toBe(reason);
  });
});

describe('DigiKey v4 公开目录', () => {
  it('使用 Products 结构、公开阶梯价和库存交期，且无客户账号请求头', async () => {
    const dr = { Products: [{
      ManufacturerProductNumber: 'QA-CAP-0603', Manufacturer: { Name: 'Murata' },
      QuantityAvailable: 4510, ManufacturerLeadWeeks: '12', ProductStatus: { Status: 'Active' },
      ProductVariations: [
        { DigiKeyProductNumber: 'QA-0603-CT', StandardPricing: [{ BreakQuantity: 1, UnitPrice: 0.38 },
          { BreakQuantity: 100, UnitPrice: 0.19 }], MyPricing: [{ BreakQuantity: 1, UnitPrice: 0.01 }] },
        { DigiKeyProductNumber: 'QA-0603-TR', QuantityAvailableForPackageType: 4000,
          StandardPricing: [{ BreakQuantity: 4000, UnitPrice: 0.11 }], CustomerPricing: [{ BreakQuantity: 1, UnitPrice: 0.02 }] },
      ],
    }] };
    const transport = vi.fn<ProviderTransport>(async (url, options) => {
      expect(Object.keys(options.headers).map((key) => key.toLowerCase())).not.toContain('x-digikey-customer-id');
      const body = url.pathname.endsWith('/token') ? { access_token: 'test-credential-266', expires_in: 3600 } : dr;
      return { status: 200, body: (async function* () { yield Buffer.from(JSON.stringify(body)); })() };
    });
    const [digikey] = createExternalProviders({ env: {
      DIGIKEY_CLIENT_ID: 'fixture-client', DIGIKEY_CLIENT_SECRET: 'fixture-secret',
    }, transport });
    const parts = await digikey.search('QA-CAP-0603');
    expect(transport.mock.calls.map(([url]) => url.pathname)).toEqual([
      '/v1/oauth2/token', '/products/v4/search/keyword',
    ]);
    expect(parts.map(({ externalPartNo, stockQty, leadTime, lifecycle, publicTierPrices }) =>
      ({ externalPartNo, stockQty, leadTime, lifecycle, publicTierPrices }))).toEqual([
      { externalPartNo: 'QA-0603-CT', stockQty: 4510, leadTime: '12 周', lifecycle: 'Active', publicTierPrices: [
        { provider: 'digikey', currency: 'USD', quantity: 1, unitPrice: 0.38 },
        { provider: 'digikey', currency: 'USD', quantity: 100, unitPrice: 0.19 },
      ] },
      { externalPartNo: 'QA-0603-TR', stockQty: 4000, leadTime: '12 周', lifecycle: 'Active', publicTierPrices: [
        { provider: 'digikey', currency: 'USD', quantity: 4000, unitPrice: 0.11 },
      ] },
    ]);
    expect(JSON.stringify(parts)).not.toMatch(/MyPricing|CustomerPricing|0\.01|0\.02/u);
  });
});
