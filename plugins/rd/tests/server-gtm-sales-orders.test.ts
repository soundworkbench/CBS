import { describe, expect, it, vi } from 'vitest';

vi.mock('@nocobase/database', () => ({
  defineCollection: (c: any) => c,
}));

import { getGtmActions, registerGtmCollections } from '../src/server/gtm/index';
import { sanitizeGtmSegmentLabel, sanitizeGtmString } from '../src/server/gtm/guards';
import { SHELF_PROMOTION_NOTICE } from '../src/shared/gtm/index';

function matchesWhere(row: Record<string, any>, where?: Record<string, any>): boolean {
  if (!where) return true;
  for (const [k, v] of Object.entries(where)) {
    if (v === null) {
      if (row[k] !== null && row[k] !== undefined) return false;
    } else if (Array.isArray(v)) {
      if (!v.includes(row[k])) return false;
    } else if (row[k] !== v) {
      return false;
    }
  }
  return true;
}

function createMockDb() {
  const tables = new Map<string, Array<Record<string, any>>>();
  const collections = new Map<string, any>();
  let autoId = 1;

  function makeModel(name: string) {
    const getRows = () => {
      if (!tables.has(name)) tables.set(name, []);
      return tables.get(name)!;
    };
    const wrap = (row: Record<string, any>) => ({
      ...row,
      toJSON: () => structuredClone(row),
    });

    return {
      async findAll(opts: Record<string, any> = {}) {
        return getRows()
          .filter((r) => matchesWhere(r, opts.where))
          .map(wrap);
      },
      async findOne(opts: Record<string, any> = {}) {
        const found = getRows().find((r) => matchesWhere(r, opts.where));
        return found ? wrap(found) : null;
      },
      async create(values: Record<string, any>) {
        const now = new Date('2026-12-10T09:00:00.000Z');
        const row = {
          id: autoId++,
          ...structuredClone(values),
          created_at: values.created_at ?? now,
          updated_at: values.updated_at ?? now,
        };
        getRows().push(row);
        return wrap(row);
      },
      async update(values: Record<string, any>, opts: Record<string, any> = {}) {
        const rows = getRows();
        let affected = 0;
        for (const row of rows) {
          if (matchesWhere(row, opts.where)) {
            Object.assign(row, structuredClone(values));
            affected += 1;
          }
        }
        return [affected];
      },
    };
  }

  const db: any = {
    sequelize: {
      getDialect: () => 'postgres',
      query: vi.fn().mockResolvedValue([[], {}]),
      transaction: async <T>(cb: (tx: unknown) => Promise<T>) => cb({ txId: Date.now() }),
    },
    hasCollection: (name: string) => collections.has(name),
    collection: (def: { name: string }) => {
      const col = { name: def.name, model: makeModel(def.name) };
      collections.set(def.name, col);
      return col;
    },
    getCollection: (name: string) => {
      if (!collections.has(name) && name === 'rolesUsers') {
        collections.set(name, { name, model: makeModel(name) });
      }
      return collections.get(name);
    },
    seedRole: (userId: string, roleName: string) => {
      if (!tables.has('rolesUsers')) tables.set('rolesUsers', []);
      tables.get('rolesUsers')!.push({ userId, roleName });
    },
  };
  registerGtmCollections(db);
  return db;
}

function makeCtx(
  db: any,
  userId: string,
  body: Record<string, any> = {},
  query: Record<string, any> = {},
): any {
  return {
    db,
    status: 200,
    body: undefined as any,
    headers: {},
    state: { currentUser: { id: userId, username: userId } },
    request: { method: 'POST', headers: {}, body, query },
    action: { params: { ...query, values: body } },
  };
}

describe('GTM Hub Server — 656 Sales Kits Compliance/SoD & First-Three Orders Shelf Promotion', () => {
  it('enforces internal_faq redline (internal_only + no external share) and blocks export check with 403', async () => {
    const db = createMockDb();
    db.seedRole('u-author', 'planning_editor');
    db.seedRole('u-reviewer', 'planning_admin');
    const actions = getGtmActions(db);

    // Attempt 1: create internal_faq with audience_scope = customer -> 403
    const badScopeCtx = makeCtx(db, 'u-author', {
      kit_code: 'KIT-FAQ-BAD-1',
      kit_type: 'internal_faq',
      target_roles_json: ['sales', 'presales_fae'],
      title: 'GRID14 内部异议应答 FAQ',
      summary_content: '仅限内部销售与 FAE 查阅的产品边界说明与常见异议应答',
      audience_scope: 'customer',
      external_share_allowed: false,
      version_label: 'v1.0',
    });
    await actions.gtmSalesKitUpsert(badScopeCtx, async () => {});
    expect(badScopeCtx.status).toBe(403);
    expect(badScopeCtx.body.error.code).toBe('INTERNAL_FAQ_EXTERNAL_SHARE_FORBIDDEN');

    // Attempt 2: create internal_faq with external_share_allowed = true -> 403
    const badShareCtx = makeCtx(db, 'u-author', {
      kit_code: 'KIT-FAQ-BAD-2',
      kit_type: 'internal_faq',
      target_roles_json: ['sales'],
      title: 'GRID14 内部 FAQ',
      summary_content: '内部应答要点',
      audience_scope: 'internal_only',
      external_share_allowed: true,
      version_label: 'v1.0',
    });
    await actions.gtmSalesKitUpsert(badShareCtx, async () => {});
    expect(badShareCtx.status).toBe(403);

    // Attempt 3: create internal_faq properly -> forced internal_only & external_share_allowed = false
    const okFaqCtx = makeCtx(db, 'u-author', {
      kit_code: 'KIT-FAQ-OK-1',
      kit_type: 'internal_faq',
      target_roles_json: ['sales', 'presales_fae'],
      title: 'GRID14 内部边界与异议应答 FAQ',
      summary_content: '内部销售培训材料：强干扰工况下阵列增益调整建议与交付边界说明。',
      version_label: 'v1.0',
    });
    await actions.gtmSalesKitUpsert(okFaqCtx, async () => {});
    expect(okFaqCtx.status).toBe(200);
    const faq = okFaqCtx.body.data;
    expect(faq.audience_scope).toBe('internal_only');
    expect(faq.external_share_allowed).toBe(false);

    const reclassify = makeCtx(db, 'u-author', {
      ...okFaqCtx.request.body,
      id: faq.id,
      expected_lock_version: 1,
      kit_type: 'case_study',
      audience_scope: 'customer',
      external_share_allowed: true,
    });
    await actions.gtmSalesKitUpsert(reclassify, async () => {});
    expect(reclassify.status).toBe(403);
    expect(reclassify.body.error.code).toBe('INTERNAL_FAQ_TYPE_LOCKED');
    expect(await db.getCollection('rd_gtm_sales_kits').model.findOne({ where: { id: faq.id } }))
      .toMatchObject({ kit_type: 'internal_faq', audience_scope: 'internal_only', external_share_allowed: false });

    // Submit & publish by distinct reviewer
    const submitCtx = makeCtx(db, 'u-author', {
      id: faq.id,
      expected_lock_version: 1,
      target_status: 'in_review',
    });
    await actions.gtmSalesKitPublish(submitCtx, async () => {});
    expect(submitCtx.status).toBe(200);

    const publishCtx = makeCtx(db, 'u-reviewer', {
      id: faq.id,
      expected_lock_version: 2,
      target_status: 'published',
    });
    await actions.gtmSalesKitPublish(publishCtx, async () => {});
    expect(publishCtx.status).toBe(200);

    // Even after published, calling export check on internal_faq MUST return 403!
    const exportCtx = makeCtx(db, 'u-reviewer', {}, { id: String(faq.id) });
    await actions.gtmSalesKitExportCheck(exportCtx, async () => {});
    expect(exportCtx.status).toBe(403);
    expect(exportCtx.body.error.code).toBe('INTERNAL_FAQ_EXTERNAL_SHARE_FORBIDDEN');
  });

  it('blocks procurement cost-floor leaks in config_quote and computes 300-500 word guidance for one_pager + SoD', async () => {
    const db = createMockDb();
    db.seedRole('u-creator', 'planning_editor');
    db.seedRole('u-approver', 'admin');
    const actions = getGtmActions(db);

    // config_quote containing 采购底价 / 供应商实采价 -> 400
    const leakQuoteCtx = makeCtx(db, 'u-creator', {
      kit_code: 'KIT-CFG-BAD',
      kit_type: 'config_quote',
      target_roles_json: ['sales', 'channel_partner'],
      title: 'GRID14 选配报价表',
      summary_content: '标准选配编码 GRID-14-X，供应商实采价 12000 元，采购底价不可突破',
      audience_scope: 'channel',
      external_share_allowed: true,
      version_label: 'v1.0',
    });
    await actions.gtmSalesKitUpsert(leakQuoteCtx, async () => {});
    expect(leakQuoteCtx.status).toBe(400);
    expect(leakQuoteCtx.body.error.code).toBe('CONFIG_QUOTE_COST_FLOOR_FORBIDDEN');

    // one_pager with optimal 360 Chinese characters
    const optimalCopy = '光学成像仪面向电力与石化巡检场景提供高效部件缺陷与气体泄漏定位能力'.repeat(11);
    const opCtx = makeCtx(db, 'u-creator', {
      kit_code: 'KIT-OP-2624',
      kit_type: 'one_pager',
      target_roles_json: ['sales', 'key_account_mgr'],
      title: 'GRID14 销售一纸禅',
      summary_content: optimalCopy,
      audience_scope: 'customer',
      external_share_allowed: true,
      version_label: 'v1.0',
    });
    await actions.gtmSalesKitUpsert(opCtx, async () => {});
    expect(opCtx.status).toBe(200);
    const kit = opCtx.body.data;
    expect(kit.word_count).toBeGreaterThanOrEqual(300);
    expect(kit.word_count).toBeLessThanOrEqual(500);
    expect(kit.one_pager_guidance?.status).toBe('optimal');

    // Submit to in_review
    const reviewCtx = makeCtx(db, 'u-creator', {
      id: kit.id,
      expected_lock_version: 1,
      target_status: 'in_review',
    });
    await actions.gtmSalesKitPublish(reviewCtx, async () => {});
    expect(reviewCtx.status).toBe(200);

    // SoD: creator self-approval -> MUST reject with 403!
    const selfPubCtx = makeCtx(db, 'u-creator', {
      id: kit.id,
      expected_lock_version: 2,
      target_status: 'published',
    });
    await actions.gtmSalesKitPublish(selfPubCtx, async () => {});
    expect(selfPubCtx.status).toBe(403);
    expect(selfPubCtx.body.error.code).toBe('SOD_SELF_APPROVAL_FORBIDDEN');

    for (const reviewerField of ['reviewer_user_id', 'reviewerUserId']) {
      const forgedReviewer = makeCtx(db, 'u-approver', {
        id: kit.id,
        expected_lock_version: 2,
        target_status: 'published',
        [reviewerField]: 'u-other',
      });
      await actions.gtmSalesKitPublish(forgedReviewer, async () => {});
      expect(forgedReviewer.status).toBe(403);
      expect(forgedReviewer.body.error.code).toBe('REVIEWER_ID_MISMATCH');
    }

    // Distinct reviewer publishes -> 200, sets reviewer_user_id and published_at
    const approverPubCtx = makeCtx(db, 'u-approver', {
      id: kit.id,
      expected_lock_version: 2,
      target_status: 'published',
    });
    await actions.gtmSalesKitPublish(approverPubCtx, async () => {});
    expect(approverPubCtx.status).toBe(200);
    expect(approverPubCtx.body.data.approval_status).toBe('published');
    expect(approverPubCtx.body.data.reviewer_user_id).toBe('u-approver');
    expect(approverPubCtx.body.data.published_at).toBeTruthy();

    // CAS mismatch on supersede -> 409
    const staleSupCtx = makeCtx(db, 'u-approver', {
      id: kit.id,
      expected_lock_version: 2,
      target_status: 'superseded',
    });
    await actions.gtmSalesKitPublish(staleSupCtx, async () => {});
    expect(staleSupCtx.status).toBe(409);

    // Export check on published customer one_pager -> 200 allowed
    const exportOkCtx = makeCtx(db, 'u-approver', {}, { id: String(kit.id) });
    await actions.gtmSalesKitExportCheck(exportOkCtx, async () => {});
    expect(exportOkCtx.status).toBe(200);
    expect(exportOkCtx.body.data.allowed).toBe(true);
  });

  it.each([
    ['{"options":[{"procurementCostCny":4321}]}', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['供应商实际成交单价 1280 元', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['供货商含税采购单价 1280 元', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['目录价：2500 元；原厂结算价 1280 元', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['代理商未税采购价 1280 元', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['拿货核价 1280 元', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['PO 价 1280 元', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['cost floor 1280', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['purchase price 1280', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['supplier price 1280', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['unit cost 1280', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['landed cost 1280', 'CONFIG_QUOTE_COST_FLOOR_FORBIDDEN'],
    ['标准配置说明：1280 元', 'CONFIG_QUOTE_CONTENT_INVALID'],
    ['标准选配：一千二百八十块', 'CONFIG_QUOTE_CONTENT_INVALID'],
    ['标准选配规格 GRID-14-X 1280', 'CONFIG_QUOTE_CONTENT_INVALID'],
    ['目录价：1280 元，渠道折扣 5%', 'CONFIG_QUOTE_CONTENT_INVALID'],
  ])('blocks non-catalog quote content across write, review, list and export (%s)', async (dirtyBody, code) => {
    const db = createMockDb();
    db.seedRole('u-reviewer', 'planning_admin');
    db.seedRole('u-reader', 'finance_viewer');
    const actions = getGtmActions(db);
    const model = db.getCollection('rd_gtm_sales_kits').model;
    const kit = {
      kit_type: 'config_quote',
      kit_code: 'LEGACY-QUOTE',
      title: '公开目录价',
      summary_content: '公开目录价区间：2,000–3,000 元\n标准选配编码 GRID-14-X，阵列规格 16 通道',
      target_roles_json: ['sales'],
      audience_scope: 'customer',
      external_share_allowed: true,
      lock_version: 1,
      created_by_user_id: 'u-author',
    };

    const created = makeCtx(db, 'u-reviewer', { ...kit, kit_code: 'CLEAN-QUOTE' });
    await actions.gtmSalesKitUpsert(created, async () => {});
    expect(created.status).toBe(200);
    const clean = created.body.data;
    const badCreate = makeCtx(db, 'u-reviewer', { ...kit, summary_content: dirtyBody });
    await actions.gtmSalesKitUpsert(badCreate, async () => {});
    expect(badCreate.status).toBe(400);
    expect(badCreate.body.error.code).toBe(code);
    const badUpdate = makeCtx(db, 'u-reviewer', {
      ...kit, id: clean.id, expected_lock_version: clean.lock_version, summary_content: dirtyBody,
    });
    await actions.gtmSalesKitUpsert(badUpdate, async () => {});
    expect(badUpdate.status).toBe(400);
    expect(badUpdate.body.error.code).toBe(code);
    expect(await model.findOne({ where: { id: clean.id } })).toMatchObject({
      summary_content: kit.summary_content,
      lock_version: clean.lock_version,
    });

    const dirtyRows = await Promise.all(['draft', 'in_review', 'published'].map((approval_status, index) =>
      model.create({ ...kit, kit_code: `LEGACY-QUOTE-${index}`, approval_status, summary_content: dirtyBody }),
    ));
    await model.update({ approval_status: 'published' }, { where: { id: clean.id } });

    const list = makeCtx(db, 'u-reader');
    await actions.gtmSalesKitList(list, async () => {});
    expect(list.status).toBe(200);
    expect(list.body.data.items.filter((item: { id: number }) => item.id !== clean.id)).toEqual(
      Array.from({ length: 3 }, () => expect.objectContaining({
        summary_content: '[报价内容已隔离]',
        external_share_allowed: false,
        word_count: 0,
      })),
    );
    expect(JSON.stringify(list.body)).not.toMatch(/1280|4321/);
    expect(list.body.data.items.find((item: { id: number }) => item.id === clean.id).summary_content)
      .toBe(kit.summary_content);

    for (const [index, target_status] of ['in_review', 'published'].entries()) {
      const transition = makeCtx(db, 'u-reviewer', {
        id: dirtyRows[index].id, target_status, expected_lock_version: 1,
      });
      await actions.gtmSalesKitPublish(transition, async () => {});
      expect(transition.status).toBe(400);
      expect(transition.body.error.code).toBe(code);
    }

    const denied = makeCtx(db, 'u-reader', {}, { id: dirtyRows[2].id });
    await actions.gtmSalesKitExportCheck(denied, async () => {});
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe(code);
    const allowed = makeCtx(db, 'u-reader', {}, { id: clean.id });
    await actions.gtmSalesKitExportCheck(allowed, async () => {});
    expect(allowed.status).toBe(200);
  });

  it.each([
    '标准选配编码 GRID-14-X，阵列规格 16 通道',
    '公开目录价为 2 万元',
    '公开目录价区间：900-1400 元/套',
    '标准配置包括 16 通道阵列。公开目录价区间：2,000 至 3,000 元。',
  ])('accepts explicit catalog prices and non-price specifications (%s)', async (summary_content) => {
    const db = createMockDb();
    db.seedRole('u-writer', 'planning_editor');
    db.seedRole('u-reader', 'finance_viewer');
    const actions = getGtmActions(db);
    const ctx = makeCtx(db, 'u-writer', {
      kit_code: 'KIT-QUOTE',
      kit_type: 'config_quote',
      target_roles_json: ['sales'],
      title: '标准配置对照',
      summary_content,
    });
    await actions.gtmSalesKitUpsert(ctx, async () => {});
    expect(ctx.status).toBe(200);
    expect(ctx.body.data.summary_content).toBe(summary_content);

    const model = db.getCollection('rd_gtm_sales_kits').model;
    const historical = await model.create({ ...ctx.request.body, kit_code: 'LEGACY-QUOTE' });
    const list = makeCtx(db, 'u-reader');
    await actions.gtmSalesKitList(list, async () => {});
    expect(list.status).toBe(200);
    expect(list.body.data.items.find((item: { id: number }) => item.id === historical.id)?.summary_content)
      .toBe(summary_content);
  });

  it.each([
    '900-1400 元/套', '100-500 件', '100-5000 件', '200-1000',
    '电话：900-1400 元/套', 'Tel: 200-1000 Hz',
    '00900-1400 元/套', '+900-1400 元/套',
  ])('preserves number ranges in general and segment text (%s)', (text) => {
    expect(sanitizeGtmString(text)).toBe(text);
    expect(sanitizeGtmSegmentLabel(text)).toBe(text);
  });

  it('rejects a procurement field even when the visible catalog summary is valid', async () => {
    const db = createMockDb();
    db.seedRole('u-writer', 'planning_editor');
    const ctx = makeCtx(db, 'u-writer', {
      kit_code: 'KIT-QUOTE',
      kit_type: 'config_quote',
      target_roles_json: ['sales'],
      title: '标准配置对照',
      summary_content: '公开目录价为 2 万元',
      quote: { supplierActualPurchasePrice: 4321 },
    });
    await getGtmActions(db).gtmSalesKitUpsert(ctx, async () => {});
    expect(ctx.status).toBe(400);
    expect(ctx.body.error.code).toBe('CONFIG_QUOTE_COST_FLOOR_FORBIDDEN');
  });

  it.each([
    ['(415) 555-0199', '555-0199', '已脱敏电话号码'],
    ['415-555-0199', '555-0199', '已脱敏电话号码'],
    ['415.555.0199', '555.0199', '已脱敏电话号码'],
    ['0571-88888888', '88888888', '已脱敏电话号码'],
    ['(0571)88888888', '88888888', '已脱敏电话号码'],
    ['138 0013 8000', '0013 8000', '已脱敏手机号码'],
    ['138-0013-8000', '0013-8000', '已脱敏手机号码'],
    ['Tel: 555-0199', '555-0199', '已脱敏电话号码'],
    ['电话：555-0199', '555-0199', '已脱敏电话号码'],
    ['8888888', '8888888', '已脱敏电话号码'],
    ['联系人 张三', '张三', '已脱敏联系人姓名'],
    ['对接人 李四', '李四', '已脱敏联系人姓名'],
    ['负责人 王五', '王五', '已脱敏联系人姓名'],
    ['客户经理 测试甲乙', '测试甲乙', '已脱敏联系人姓名'],
    ['销售代表 测试丙丁', '测试丙丁', '已脱敏联系人姓名'],
    ['Contact John Smith', 'John Smith', '已脱敏联系人姓名'],
    ['Attn Jane Doe', 'Jane Doe', '已脱敏联系人姓名'],
    ['attn jane doe', 'jane doe', '已脱敏联系人姓名'],
  ])('rejects and redacts local contact data in order segments and shelf groups (%s)', async (contact, fragment, mask) => {
    const db = createMockDb();
    db.seedRole('u-writer', 'planning_editor');
    db.seedRole('u-reader', 'finance_viewer');
    const actions = getGtmActions(db);
    const order = {
      record_type: 'lighthouse_order',
      outcome: 'won',
      funnel_stage: 'first_three_lighthouse',
      customer_segment_label: `华东石化 ${contact}`,
      product_line: '示例光学设备',
    };

    const denied = makeCtx(db, 'u-writer', order);
    await actions.gtmFirstOrderUpsert(denied, async () => {});
    expect(denied.status).toBe(400);
    expect(denied.body.error.code).toBe('GTM_PII_VIOLATION');
    expect(JSON.stringify(denied.body)).not.toContain(fragment);

    const model = db.getCollection('rd_gtm_first_orders').model;
    for (let i = 0; i < 3; i++) {
      await model.create({ ...order, product_line: `示例光学设备 ${contact}` });
    }
    const list = makeCtx(db, 'u-reader');
    await actions.gtmFirstOrdersList(list, async () => {});
    expect(list.status).toBe(200);
    expect(list.body.data.items).toHaveLength(3);
    expect(list.body.data.items[0]).toMatchObject({
      customer_segment_label: `华东石化 [${mask}]`,
      product_line: `示例光学设备 [${mask}]`,
    });
    expect(list.body.data.shelf_promotion_groups).toEqual([
      expect.objectContaining({
        group_key: expect.stringMatching(/^redacted:/),
        product_line: `示例光学设备 [${mask}]`,
        notice: expect.stringContaining(`[${mask}]`),
        won_lighthouse_count: 3,
      }),
    ]);
    expect(JSON.stringify(list.body)).not.toContain(fragment);
  });

  it.each([
    '0086 138 0013 8000',
    '001 415 555 0199',
    '0571 88888888',
  ])('rejects and redacts dialling formats in win/loss reason details (%s)', async (phone) => {
    const db = createMockDb();
    db.seedRole('u-writer', 'planning_editor');
    db.seedRole('u-reader', 'finance_viewer');
    const actions = getGtmActions(db);
    const order = {
      record_type: 'win_loss_review',
      outcome: 'lost',
      funnel_stage: 'first_three_lighthouse',
      customer_segment_label: '华东石化',
      product_line: '示例光学设备',
      win_loss_reasons_json: [{ tag: 'service', impact: 'negative', detail: `回访记录 ${phone}` }],
    };

    const denied = makeCtx(db, 'u-writer', order);
    await actions.gtmFirstOrderUpsert(denied, async () => {});
    expect(denied.status).toBe(400);
    expect(denied.body.error.code).toBe('GTM_PII_VIOLATION');
    expect(JSON.stringify(denied.body)).not.toContain(phone);

    await db.getCollection('rd_gtm_first_orders').model.create(order);
    const list = makeCtx(db, 'u-reader');
    await actions.gtmFirstOrdersList(list, async () => {});
    expect(list.status).toBe(200);
    expect(list.body.data.items[0].win_loss_reasons_json[0].detail).toBe('回访记录 [已脱敏电话号码]');
  });

  it('redacts historical sales and first-order rows, groups and error bodies', async () => {
    const db = createMockDb();
    db.seedRole('u-reader', 'finance_viewer');
    db.seedRole('u-writer', 'planning_editor');
    const actions = getGtmActions(db);
    const email = 'fixture@example.org';
    const contact = '负责人姓名：测试甲乙';
    const phone = '+44 20 7946 0999';
    const idCard = ['1101', '0019990101', '000X'].join('');
    const mobile = ['139', '0000', '0000'].join('');
    const feishu = [['ou', 'fixture0000e000'].join('_'), ['on', 'fixture0000e000'].join('_')];
    const fixtures = [email, contact, phone, idCard, mobile, ...feishu];
    const sales = db.getCollection('rd_gtm_sales_kits').model;
    const first = db.getCollection('rd_gtm_first_orders').model;
    const kit = await sales.create({
      title: contact,
      kit_type: 'case_study',
      target_roles_json: ['sales', { owner_name: email }, email],
      summary_content: fixtures.join('；'),
      approval_status: 'in_review',
      created_by_user_id: email,
      lock_version: 1,
    });
    db.seedRole(email, 'planning_admin');
    const selfApproval = makeCtx(db, email, { id: kit.id, expected_lock_version: 1, target_status: 'published' });
    await actions.gtmSalesKitPublish(selfApproval, async () => {});
    expect(selfApproval.status).toBe(403);
    expect(selfApproval.body.error.code).toBe('SOD_SELF_APPROVAL_FORBIDDEN');

    for (let count = 0; count < 3; count += 1) {
      await first.create({
        record_type: 'lighthouse_order', outcome: 'won', product_line: email,
        customer_segment_label: contact,
        win_loss_reasons_json: [
          { tag: 'price', impact: 'positive', detail: phone, contact_name: contact },
          { tag: 'service', impact: 'neutral', detail: { owner_name: email } },
        ],
      });
    }

    const salesList = makeCtx(db, 'u-reader');
    const ordersList = makeCtx(db, 'u-reader');
    const summary = makeCtx(db, 'u-reader');
    await actions.gtmSalesKitList(salesList, async () => {});
    await actions.gtmFirstOrdersList(ordersList, async () => {});
    await actions.gtmSummary(summary, async () => {});
    expect(salesList.body.data.items[0].target_roles_json).toEqual(['sales']);
    expect(ordersList.body.data.items[0].win_loss_reasons_json).toEqual([
      { tag: 'price', impact: 'positive', detail: expect.stringContaining('已脱敏') },
    ]);
    expect(ordersList.body.data.shelf_promotion_groups[0]).toMatchObject({
      product_line: expect.stringContaining('已脱敏'),
      notice: expect.stringContaining('已脱敏'),
      won_lighthouse_count: 3,
    });

    const invalidEnum = makeCtx(db, 'u-writer', {
      kit_code: 'KIT-ENUM',
      kit_type: email,
      target_roles_json: ['sales'],
      title: '目录资料',
      summary_content: '目录说明',
    });
    await actions.gtmSalesKitUpsert(invalidEnum, async () => {});
    expect(invalidEnum.status).toBe(400);
    expect(invalidEnum.body.error.message).toBe('销售工具包参数核验失败');
    vi.spyOn(sales, 'findAll').mockRejectedValueOnce(new Error(fixtures.join(' ')));
    const databaseError = makeCtx(db, 'u-reader');
    await actions.gtmSalesKitList(databaseError, async () => {});
    expect(databaseError.status).toBe(500);

    const output = JSON.stringify([salesList, ordersList, summary, invalidEnum, databaseError, selfApproval]
      .map((ctx) => ctx.body));
    for (const raw of [...fixtures, 'contact_name', 'owner_name', '测试甲乙']) {
      expect(output).not.toContain(raw);
    }
  });

  it('recalculates both groups after moving, changing status or reclassifying won orders', async () => {
    const db = createMockDb();
    db.seedRole('u-pmo', 'planning_admin');
    const actions = getGtmActions(db);
    const model = db.getCollection('rd_gtm_first_orders').model;
    const oldGroup = {
      product_tree_node_id: null,
      product_line: '样板线 A',
      record_type: 'lighthouse_order',
      outcome: 'won',
      customer_segment_label: '行业 A',
      funnel_stage: 'first_three_lighthouse',
      lock_version: 1,
      shelf_promotion_recommended: true,
    };
    const wins = await Promise.all(Array.from({ length: 3 }, () => model.create(oldGroup)));
    const lost = await model.create({ ...oldGroup, outcome: 'lost' });
    const inProgress = await model.create({ ...oldGroup, outcome: 'in_progress' });
    const upsert = async (changes: Record<string, unknown>) => {
      const ctx = makeCtx(db, 'u-pmo', { ...oldGroup, ...changes });
      await actions.gtmFirstOrderUpsert(ctx, async () => {});
      expect(ctx.status).toBe(200);
      return ctx.body.data;
    };

    for (const [index, win] of wins.entries()) {
      const moved = await upsert({
        id: win.id, product_tree_node_id: 'tree-b', product_line: '样板线 B', expected_lock_version: 1,
      });
      expect(moved.lighthouse_won_count).toBe(index + 1);
      expect(moved.shelf_promotion_recommended).toBe(index === 2);
    }
    const remaining = await model.findAll({ where: { id: [lost.id, inProgress.id] } });
    expect(remaining.every((row: { shelf_promotion_recommended: boolean }) => !row.shelf_promotion_recommended)).toBe(true);

    // Legacy stale values never override a live zero count.
    await model.update({ shelf_promotion_recommended: true }, { where: { id: lost.id } });
    const list = makeCtx(db, 'u-pmo', {}, { product_line: '样板线 A' });
    await actions.gtmFirstOrdersList(list, async () => {});
    expect(list.body.data.items).toEqual(Array.from({ length: 2 }, () => expect.objectContaining({
      lighthouse_won_count: 0, shelf_promotion_recommended: false,
    })));

    const moved = { product_tree_node_id: 'tree-b', product_line: '样板线 B' };
    const statusChanged = await upsert({ ...moved, id: wins[0].id, outcome: 'lost', expected_lock_version: 2 });
    expect(statusChanged.shelf_promotion_recommended).toBe(false);
    await upsert({ ...moved, id: wins[0].id, expected_lock_version: 3 });
    const typeChanged = await upsert({ ...moved, id: wins[1].id, record_type: 'win_loss_review', expected_lock_version: 2 });
    expect(typeChanged.lighthouse_won_count).toBe(2);
    const finalRow = await model.findOne({ where: { id: wins[2].id } });
    expect(finalRow.shelf_promotion_recommended).toBe(false);
  });

  it('rejects PII in first orders, validates order_slot, and triggers public shelf promotion at >= 3 won lighthouse orders', async () => {
    const db = createMockDb();
    db.seedRole('u-pmo', 'planning_admin');
    const actions = getGtmActions(db);

    // 1. PII rejection: phone / ID card / Feishu ID / personal contact name -> 400
    const piiPayloads = [
      '华东炼化客户 ' + ['139', '0000', '5678'].join('') + '',
      '华南电网 ' + ['3101', '0019990101', '1234'].join('') + '',
      '华北化工 ' + ['ou', 'fixture00007890'].join('_') + '',
      '联系人：陈某某 华东电力大客户',
    ];
    for (const label of piiPayloads) {
      const piiCtx = makeCtx(db, 'u-pmo', {
        record_type: 'lighthouse_order',
        order_slot: '1',
        customer_segment_label: label,
        funnel_stage: 'first_three_lighthouse',
        is_existing_customer: true,
        outcome: 'won',
        win_loss_reasons_json: [{ tag: 'performance', impact: 'positive' }],
        product_line: '示例光学设备',
      });
      await actions.gtmFirstOrderUpsert(piiCtx, async () => {});
      expect(piiCtx.status, `PII must be rejected for: ${label}`).toBe(400);
      expect(piiCtx.body.error.code).toBe('GTM_PII_VIOLATION');
    }

    // 2. order_slot disallowed on win_loss_review -> 400
    const badSlotCtx = makeCtx(db, 'u-pmo', {
      record_type: 'win_loss_review',
      order_slot: '1',
      customer_segment_label: '华东新能源电池产线集群',
      funnel_stage: 'validation_proto',
      is_existing_customer: false,
      outcome: 'lost',
      win_loss_reasons_json: [{ tag: 'lead_time', impact: 'negative', detail: '交付周期偏长' }],
      product_line: '示例光学设备',
    });
    await actions.gtmFirstOrderUpsert(badSlotCtx, async () => {});
    expect(badSlotCtx.status).toBe(400);

    // 3. Create 1st & 2nd won lighthouse orders -> shelf_promotion_recommended = false
    const segments = [
      { slot: '1', label: '华东大型石化炼化基地 A 类存量客户' },
      { slot: '2', label: '南方省级电网高压变电巡检标杆单位' },
      { slot: '3', label: '西北煤化工防护区气密检测大客户' },
    ] as const;

    let firstOrderId = 0;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      const ctx = makeCtx(db, 'u-pmo', {
        product_tree_node_id: 'PT-GRID14-GEN2',
        record_type: 'lighthouse_order',
        order_slot: seg.slot,
        customer_segment_label: seg.label,
        funnel_stage: 'first_three_lighthouse',
        is_existing_customer: true,
        outcome: 'won',
        win_loss_reasons_json: [{ tag: 'ex_proof_cert', impact: 'positive', detail: '防护认证齐全' }],
        product_line: '示例光学设备',
      });
      await actions.gtmFirstOrderUpsert(ctx, async () => {});
      expect(ctx.status).toBe(200);
      if (i === 0) firstOrderId = ctx.body.data.id;
      if (i < 2) {
        expect(ctx.body.data.shelf_promotion_recommended).toBe(false);
      } else {
        // 3rd won lighthouse order automatically triggers「满三单建议收归公共货架」!
        expect(ctx.body.data.shelf_promotion_recommended).toBe(true);
        expect(ctx.body.data.shelf_promotion_notice).toBe(SHELF_PROMOTION_NOTICE);
        expect(ctx.body.data.lighthouse_won_count).toBe(3);
      }
    }

    // 4. CAS 409 check on updating first order with stale lock_version
    const staleOrderCtx = makeCtx(db, 'u-pmo', {
      id: firstOrderId,
      expected_lock_version: 99,
      product_tree_node_id: 'PT-GRID14-GEN2',
      record_type: 'lighthouse_order',
      order_slot: '1',
      customer_segment_label: '华东大型石化炼化基地 A 类存量客户',
      funnel_stage: 'scale_replication',
      is_existing_customer: true,
      outcome: 'won',
      win_loss_reasons_json: [],
      product_line: '示例光学设备',
    });
    await actions.gtmFirstOrderUpsert(staleOrderCtx, async () => {});
    expect(staleOrderCtx.status).toBe(409);

    // 5. Verify gtmFirstOrdersList & gtmSummary expose the shelf promotion recommendation
    const listCtx = makeCtx(db, 'u-pmo');
    await actions.gtmFirstOrdersList(listCtx, async () => {});
    expect(listCtx.status).toBe(200);
    expect(listCtx.body.data.total).toBe(3);
    expect(listCtx.body.data.existing_customer_ratio_pct).toBe(100);
    expect(listCtx.body.data.shelf_promotion_groups[0]?.recommended).toBe(true);
    expect(listCtx.body.data.items.every((it: any) => it.shelf_promotion_recommended === true)).toBe(
      true,
    );

    const summaryCtx = makeCtx(db, 'u-pmo');
    await actions.gtmSummary(summaryCtx, async () => {});
    expect(summaryCtx.status).toBe(200);
    expect(summaryCtx.body.data.first_orders.lighthouse_won).toBe(3);
    expect(summaryCtx.body.data.first_orders.shelf_promotion_ready_groups.length).toBe(1);
  });
});
