// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LEAD_GRADES, LEAD_STAGES, STAGE_TRANSITIONS } from '../src/shared/lead-domain';
import { AccountsPage } from '../src/client/AccountsPage';
import { buildAccountRiskInsight } from '../src/client/components/AccountFullDetailPanel';
import {
  accountHealth,
  buildAccountEntityTree,
  buildAccountTimeline,
  buildHierarchyTreeNodes,
  formatAccountIdentity,
  formatLatestFollow,
  formatOpenDeals,
  parseContactCardText,
} from '../src/client/account-helpers';
import type {
  AccountDetailResponse,
  AccountListResponse,
  AccountRecord,
  AccountTreeResponse,
  ContactRecord,
  CrmAccess,
  LeadMetadata,
  MergePreviewResponse,
} from '../src/client/api';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

// Contact data is put together at run time, so that the source never contains any.
const mail = (name: string) => [name, 'example.com'].join('@');
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000 - 60_000).toISOString();
const makePhone =(n: number) => ['138', '0000', String(n).padStart(4, '0')].join('');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeAccount(overrides: Partial<AccountRecord> = {}): AccountRecord {
  return {
    id: '201',
    accountCode: 'AC-000201',
    name: '示例声学研究院',
    legalEntityName: '示例声学研究所有限公司',
    creditCode: '91310000MA1FL0001X',
    erpBpCode: 'BP-201',
    parentGroupId: null,
    bgName: '智能传感事业群',
    bgRegionFocus: '华东',
    buName: '工业检测 BU',
    ownershipType: 'wholly_owned',
    entityIsolated: false,
    grade: 'A',
    status: 'active',
    region: 'cn-east',
    productLine: 'line_alpha',
    department: '华东大区',
    team: '一组',
    ownerId: '10',
    ownerName: '示例销售',
    lastFollowAt: '2026-12-20T08:00:00.000Z',
    version: 1,
    mergedIntoId: null,
    createdBy: '10',
    createdAt: '2026-10-01T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    isGroup: false,
    childCount: 0,
    signable: true,
    isolation: null,
    erpSummary: {
      readOnly: true,
      bpCode: 'BP-201',
      historicalDealAmount: 1_500_000,
      activeDealCount: 4,
      lastDealAt: '2026-11-15T08:00:00.000Z',
      hasOverseasDeal: false,
      domesticPoolAllowed: false,
      poolLocks: ['RECENT_DEAL'],
      receivable180d: 320_000,
    },
    ...overrides,
  };
}

function makeContact(overrides: Partial<ContactRecord> = {}): ContactRecord {
  return {
    id: '301',
    accountId: '201',
    name: '示例工程师',
    title: '研发总监',
    department: '技术部',
    decisionRole: '技术评估',
    phoneMasked: '138****0301',
    emailMasked: mail('z***'),
    imHandleMasked: 'z***',
    reportsToContactId: null,
    isDeparted: false,
    linkedDealIds: [],
    version: 1,
    createdBy: '10',
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

function makeMetadata(overrides: Partial<LeadMetadata> = {}): LeadMetadata {
  return {
    productLines: ['line_alpha', 'line_beta'],
    region: 'cn-east',
    roles: ['crm_admin', 'crm_team_lead', 'crm_sales'],
    views: ['personal', 'management'],
    stages: LEAD_STAGES,
    transitions: STAGE_TRANSITIONS,
    grades: LEAD_GRADES,
    capabilities: {
      registryVerify: false,
      convertToDeal: false,
      dedupSources: ['leads'],
    },
    ...overrides,
  };
}

function makeAccess(overrides: Partial<CrmAccess> = {}): CrmAccess {
  return {
    roles: ['crm_admin', 'crm_team_lead', 'crm_sales'],
    productLines: ['line_alpha', 'line_beta'],
    readOnly: false,
    ...overrides,
  };
}

function makeTreeResponse(): AccountTreeResponse {
  return {
    total: 3,
    truncated: false,
    roots: [
      {
        id: '100',
        masked: false,
        signable: false,
        level: 'group',
        name: '示例产业集团',
        accounts: [
          {
            id: '100',
            accountCode: 'AC-000100',
            name: '示例产业集团',
            grade: 'A',
            status: 'active',
            ownerId: '10',
            ownershipType: 'wholly_owned',
            entityIsolated: false,
            isolation: null,
            signable: false,
          },
        ],
        children: [
          {
            level: 'legal_entity',
            name: '示例制造华东有限公司',
            accounts: [],
            children: [
              {
                level: 'bg',
                name: '智能装备 BG',
                accounts: [],
                children: [
                  {
                    level: 'bu',
                    name: '精密测试 BU',
                    accounts: [
                      {
                        id: '201',
                        accountCode: 'AC-000201',
                        name: '示例制造华东有限公司',
                        grade: 'A',
                        status: 'active',
                        ownerId: '10',
                        ownershipType: 'joint_venture',
                        entityIsolated: true,
                        isolation: 'joint_venture',
                        signable: true,
                      },
                    ],
                    children: [],
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        id: '202',
        masked: false,
        signable: true,
        level: 'legal_entity',
        name: '示例理工声学实验室',
        accounts: [
          {
            id: '202',
            accountCode: 'AC-000202',
            name: '示例理工声学实验室',
            grade: 'B',
            status: 'active',
            ownerId: '12',
            ownershipType: 'university_research',
            entityIsolated: true,
            isolation: 'university_research',
            signable: true,
          },
        ],
        children: [],
      },
    ],
  };
}

describe('CRM AccountsPage frontend (Batch 2B + 7B)', () => {
  // The cockpit travels in the chunk of the deals page. Loading it once keeps the first test in time.
  beforeAll(async () => {
    await import('../src/client/DealsPage');
  }, 60_000);

  beforeEach(() => {
    (globalThis as unknown as { __WORKBENCH_ORG__?: unknown }).__WORKBENCH_ORG__ = {
      ownerLineLabels: {
        line_alpha: { zh: '工业精密检测线' },
        line_beta: { zh: '汽车声学测试线' },
      },
    };
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
    delete (globalThis as unknown as { __WORKBENCH_ORG__?: unknown }).__WORKBENCH_ORG__;
  });

  it('renders 5-column ledger with Chinese product line labels, debounced dedup on create, and bulk transfer/export', async () => {
    const accounts: AccountRecord[] = [
      makeAccount({ id: '201', accountCode: 'AC-000201', name: '示例声学研究院', productLine: 'line_alpha' }),
      makeAccount({
        id: '202',
        accountCode: 'AC-000202',
        name: '示例理工声学实验室',
        legalEntityName: '示例理工大学',
        ownershipType: 'university_research',
        entityIsolated: true,
        isolation: 'university_research',
        grade: 'B',
        productLine: 'line_beta',
        erpSummary: {
          readOnly: true,
          bpCode: null,
          historicalDealAmount: 350_000,
          activeDealCount: 1,
          lastDealAt: null,
          hasOverseasDeal: false,
          domesticPoolAllowed: true,
          poolLocks: [],
        },
      }),
    ];

    const calls: Array<{ url: string; body?: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, body });

        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          const resp: AccountListResponse = {
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: accounts.length,
            items: accounts,
          };
          return jsonResponse(resp);
        }
        if (url.includes(':checkAccountDedup')) {
          return jsonResponse({
            duplicate: true,
            checks: [
              {
                field: 'name',
                matched: true,
                masked: false,
                references: [{ id: '201', accountCode: 'AC-000201', name: '示例声学研究院' }],
              },
            ],
          });
        }
        if (url.includes(':createAccount')) {
          return jsonResponse({
            account: makeAccount({ id: '203', accountCode: 'AC-000203', name: '示例新建客户' }),
          });
        }
        if (url.includes(':batchTransferAccounts')) {
          return jsonResponse({
            batchId: 'batch-1',
            transferred: 1,
            accountIds: ['201'],
            notified: true,
          });
        }
        if (url.includes(':exportAccounts')) {
          return jsonResponse({
            exportId: 'exp-1',
            total: 2,
            columns: ['客户编号', '客户名称'],
            filename: 'crm-accounts-2026-12-23.csv',
            csv: '"客户编号","客户名称"\r\n"AC-000201","示例声学研究院"',
          });
        }
        return jsonResponse({});
      }),
    );

    render(<AccountsPage onOpenBlueprint={() => {}} />);

    // Wait for 5-column ledger
    await screen.findByText('示例声学研究院');
    expect(screen.getByText('客户主体')).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map(head => head.textContent)).toEqual([
      '', '客户主体', '健康与保护', '成交与在途商机', '最近跟进摘要', '负责人',
    ]);

    // Product line decoded via window.__WORKBENCH_ORG__.ownerLineLabels, never raw underscore
    expect(screen.getByText('工业精密检测线')).toBeTruthy();
    expect(screen.getByText('汽车声学测试线')).toBeTruthy();
    expect(screen.queryByText('line_alpha')).toBeNull();

    // Open "+ 新建客户" and trigger 300ms debounced dedup check
    fireEvent.click(screen.getByRole('button', { name: '+ 新建客户' }));
    const nameInput = screen.getByLabelText('客户名称 *');
    fireEvent.change(nameInput, { target: { value: '示例声学' } });

    await waitFor(
      () => {
        expect(screen.getByText(/检测到疑似重复客户/)).toBeTruthy();
      },
      { timeout: 1500 },
    );
    expect(calls.some(c => c.url.includes(':checkAccountDedup'))).toBe(true);

    // Submit createAccount
    fireEvent.change(nameInput, { target: { value: '示例新建客户' } });
    fireEvent.click(screen.getByRole('button', { name: '确认建档' }));
    await screen.findByText(/已建档客户「示例新建客户」/);

    // Multi-select floats BulkActionBar for batch transfer + masked export
    fireEvent.click(screen.getByRole('checkbox', { name: '选择客户 示例声学研究院' }));
    await screen.findByRole('button', { name: '批量交接负责人' });
    fireEvent.click(screen.getByRole('button', { name: '脱敏导出' }));
    await screen.findByText(/已生成脱敏导出文件 crm-accounts-2026-12-23.csv/);

    fireEvent.click(screen.getByRole('button', { name: '批量交接负责人' }));
    fireEvent.change(screen.getByLabelText('目标负责人编号 *'), { target: { value: '25' } });
    fireEvent.change(screen.getByLabelText('交接原因 *'), { target: { value: '华东区域调整' } });
    fireEvent.click(screen.getByRole('button', { name: '确认交接' }));
    await screen.findByText(/已完成 1 个客户的负责人交接/);
    expect(calls.some(c => c.url.includes(':batchTransferAccounts'))).toBe(true);
  });

  it('switches to 4-level HierarchyTreeTable with non-signable group and isolation micro-badges', async () => {
    const nodes = buildHierarchyTreeNodes(makeTreeResponse().roots);
    expect(nodes[0].data.isGroup).toBe(true);
    expect(nodes[0].children?.[0].data.level).toBe('bg');
    expect(nodes[0].children?.[0].children?.[0].data.level).toBe('bu');
    expect(nodes[0].children?.[0].children?.[0].children?.[0].data.level).toBe('legal_entity');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [makeAccount()] });
        }
        if (url.includes(':accountTree')) return jsonResponse(makeTreeResponse());
        return jsonResponse({});
      }),
    );

    render(<AccountsPage onOpenBlueprint={() => {}} />);
    await screen.findByText('示例声学研究院');

    fireEvent.click(screen.getByRole('tab', { name: '集团树视图' }));
    await screen.findByText('示例产业集团');
    expect(screen.getByText('集团·不可签约')).toBeTruthy();
    expect(screen.getByText('智能装备 BG')).toBeTruthy();
    expect(screen.getByText('精密测试 BU')).toBeTruthy();
    expect(screen.getByText('示例制造华东有限公司')).toBeTruthy();
    expect(screen.getByText('合资隔离')).toBeTruthy();
    expect(screen.getByText('高校隔离')).toBeTruthy();
  });

  it('renders 720px drawer with 3-col contact form (email + paste prefill), audited revealContact, departed styling, merge preview, and collaborator controls', async () => {
    const account1 = makeAccount({ id: '201', name: '示例声学研究院' });
    const account2 = makeAccount({ id: '202', accountCode: 'AC-000202', name: '示例声学华东分部' });
    const contacts: ContactRecord[] = [
      makeContact({ id: '301', name: '示例工程师' }),
      makeContact({ id: '302', name: '离职旧人', isDeparted: true, phoneMasked: '138****0302' }),
    ];

    const calls: Array<{ url: string; body?: unknown }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, body });

        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 2, items: [account1, account2] });
        }
        if (url.includes(':getAccount')) {
          const detail: AccountDetailResponse = {
            account: account1,
            parent: null,
            collaborators: [{ userId: '88', accessLevel: 'readonly' }],
            partners: [],
          };
          return jsonResponse(detail);
        }
        if (url.includes(':listContacts')) {
          return jsonResponse({ accountId: '201', total: contacts.length, items: contacts });
        }
        if (url.includes(':revealContact')) {
          return jsonResponse({
            contactId: '301',
            phone: makePhone(301),
            email: mail('engineer'),
            imHandle: 'engineer_wx',
          });
        }
        if (url.includes(':createContact')) {
          const created = makeContact({
            id: '303',
            name: String((body as { name?: string })?.name ?? '新联系人'),
            emailMasked: mail('b***'),
          });
          contacts.push(created);
          return jsonResponse({ contact: created });
        }
        if (url.includes(':setCollaborator')) {
          return jsonResponse({ accountId: '201', userId: '99', accessLevel: 'collaborate' });
        }
        if (url.includes(':previewMergeAccounts')) {
          const preview: MergePreviewResponse = {
            allowed: true,
            blockers: [],
            conflictingContactIds: [],
            source: account1,
            target: account2,
            result: {
              erpBpCode: 'BP-201',
              creditCode: account1.creditCode,
              historicalDealAmount: 3_000_000,
              activeDealCount: 8,
              lastDealAt: account1.erpSummary.lastDealAt,
              lastFollowAt: account1.lastFollowAt,
              hasOverseasDeal: false,
            },
            migration: { contacts: 2, collaborators: 1, partnerLinks: 0, leads: 1 },
          };
          return jsonResponse(preview);
        }
        if (url.includes(':mergeAccounts')) {
          return jsonResponse({
            account: account2,
            mergedId: '201',
            migrated: { contacts: 2, leads: 1 },
          });
        }
        return jsonResponse({});
      }),
    );

    render(<AccountsPage onOpenBlueprint={() => {}} />);
    await screen.findByText('示例声学研究院');

    // Click row (not customer name link) to open 720px drawer
    const row = screen.getByRole('button', { name: '示例声学研究院' }).closest('tr')!;
    fireEvent.click(row);

    await screen.findByText('AI 10 秒近况速览');
    expect(screen.getByText('近 180 天应收')).toBeTruthy();
    expect(screen.getByText('公海保护标识')).toBeTruthy();

    // Departed contact is preserved and marked
    expect(screen.getByText('离职旧人')).toBeTruthy();
    expect(screen.getByText('已离职')).toBeTruthy();

    // Audited revealContact displays phone, wechat, and email
    const contactCard = screen.getByText('示例工程师').closest('[data-contact-id="301"]') as HTMLElement;
    fireEvent.click(within(contactCard).getByRole('button', { name: '查看明文' }));
    await screen.findByText(mail('engineer'));
    expect(screen.getByText('engineer_wx')).toBeTruthy();
    expect(calls.some(c => c.url.includes(':revealContact'))).toBe(true);

    // Inline 3-column add contact form with paste card prefill & email
    fireEvent.click(screen.getByRole('button', { name: '+ 添加联系人' }));
    const pasteBox = screen.getByLabelText('粘贴文本/名片预填');
    fireEvent.change(pasteBox, {
      target: { value: `示例采购 采购总监\n${makePhone(888)}\n${mail('buyer')}\n微信: buyer_wx` },
    });
    fireEvent.click(screen.getByRole('button', { name: '一键解析' }));
    expect((screen.getByLabelText('邮箱') as HTMLInputElement).value).toBe(mail('buyer'));
    fireEvent.click(screen.getByRole('button', { name: '保存联系人' }));
    await screen.findByText('联系人已添加。');
    expect(calls.some(c => c.url.includes(':createContact'))).toBe(true);

    // Collaborator add
    fireEvent.change(screen.getByLabelText('成员编号'), { target: { value: '99' } });
    fireEvent.click(screen.getByRole('button', { name: '添加协作' }));
    await screen.findByText('已更新协作成员授权。');
    expect(calls.some(c => c.url.includes(':setCollaborator'))).toBe(true);
  });

  it('opens Batch 7B 3-column cockpit on customer name click and rolls back on VERSION_CONFLICT', async () => {
    const account = makeAccount({ id: '201', name: '示例声学研究院', version: 1 });
    const latestAccount = makeAccount({ id: '201', name: '示例声学研究院（他人已改）', version: 2 });
    let detailFetchCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [account] });
        }
        if (url.includes(':getAccount')) {
          detailFetchCount += 1;
          return jsonResponse({
            account: detailFetchCount > 1 ? latestAccount : account,
            parent: null,
            collaborators: [],
            partners: [
              {
                partnerId: '501',
                kind: 'integrator',
                notes: '华东核心集成商',
                partner: { id: '501', name: '示例系统集成', masked: false },
              },
            ],
          });
        }
        if (url.includes(':listContacts')) {
          return jsonResponse({ accountId: '201', total: 1, items: [makeContact()] });
        }
        if (url.includes(':updateAccount')) {
          return jsonResponse({ error: { code: 'VERSION_CONFLICT' } }, 409);
        }
        return jsonResponse({});
      }),
    );

    render(<AccountsPage onOpenBlueprint={() => {}} />);
    await screen.findByText('示例声学研究院');

    // Click customer name to enter Batch 7B 3-column cockpit
    fireEvent.click(screen.getByRole('button', { name: '示例声学研究院' }));
    await screen.findByText('核心属性');
    expect(screen.getByText('AI 10 秒近况速览')).toBeTruthy();
    expect(screen.queryByText('静态主档与原地编辑')).toBeNull();
    expect(screen.getByRole('tab', { name: /360 概况/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /在跟商机/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /互动时间轴/ })).toBeTruthy();
    const dealsSection = document.querySelector('[data-slot="account-open-deals-section"]') as HTMLElement;
    expect(within(dealsSection).getByText('在跟商机')).toBeTruthy();
    expect(screen.getByText('三层签约主体与代采路径')).toBeTruthy();
    expect(screen.getByText('示例系统集成')).toBeTruthy();

    // Edit master profile via "更多" -> "编辑主档" -> hit VERSION_CONFLICT -> auto rollback with friendly Chinese prompt
    const moreBtn = screen.getByRole('button', { name: '更多操作' });
    fireEvent.keyDown(moreBtn, { key: 'Enter' });
    const moreMenu = await screen.findByRole('menu');
    fireEvent.click(within(moreMenu).getByRole('menuitem', { name: '编辑主档' }));
    fireEvent.change(screen.getByLabelText('客户名称'), { target: { value: '我的本地修改' } });
    fireEvent.click(screen.getByRole('button', { name: '保存主档' }));

    await screen.findByText(/该客户档案已被他人更新，已自动回滚为最新数据/);
    expect(screen.getByRole('heading', { name: '示例声学研究院（他人已改）' })).toBeTruthy();

    // Verify parseContactCardText helper directly
    const parsed = parseContactCardText(`示例联系人 声学总监 ${makePhone(777)} ${mail('parsed')} 微信: parsed_im`);
    expect(parsed.email).toBe(mail('parsed'));
    expect(parsed.imHandle).toBe('parsed_im');
    expect(parsed.decisionRole).toBe('决策人');
  });

  it('opens the customer named in the path and returns to the ledger without losing the query', async () => {
    const account = makeAccount({ id: '201', name: '示例声学研究院' });
    const requested: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
      if (url.includes(':access')) return jsonResponse(makeAccess());
      if (url.includes(':listAccounts')) return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [account] });
      if (url.includes(':getAccount')) return jsonResponse({ account, parent: null, collaborators: [], partners: [] });
      if (url.includes(':listContacts')) return jsonResponse({ accountId: '201', total: 0, items: [] });
      return jsonResponse({});
    }));
    window.history.replaceState({}, '', '/crm/accounts/201?previewUserId=5');
    try {
      render(<AccountsPage onOpenBlueprint={() => {}} />);
      await screen.findByText('核心属性');
      expect(requested.some(url => url.includes(':getAccount') && url.includes('accountId=201'))).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: /返回/ }));
      expect(await screen.findByRole('button', { name: '示例声学研究院' })).toBeTruthy();
      expect(window.location.pathname).toBe('/crm/accounts');
      expect(window.location.search).toContain('previewUserId=5');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('invalidates revealed contact cache after update and does not overwrite new phone on subsequent title-only edit', async () => {
    const account = makeAccount({ id: '201', name: '示例声学研究院' });
    const oldPhone = makePhone(301);
    const newPhone = makePhone(999);
    let currentContact = makeContact({
      id: '301',
      name: '示例工程师',
      title: '研发总监',
      phoneMasked: '138****0301',
      emailMasked: mail('z***'),
      imHandleMasked: 'z***',
      version: 1,
    });
    const updatePayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;

        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [account] });
        }
        if (url.includes(':getAccount')) {
          return jsonResponse({
            account,
            parent: null,
            collaborators: [],
            partners: [],
          });
        }
        if (url.includes(':listContacts')) {
          return jsonResponse({ accountId: '201', total: 1, items: [currentContact] });
        }
        if (url.includes(':revealContact')) {
          return jsonResponse({
            contactId: '301',
            phone: oldPhone,
            email: mail('engineer'),
            imHandle: 'engineer_wx',
          });
        }
        if (url.includes(':updateContact') && body) {
          updatePayloads.push(body);
          currentContact = {
            ...currentContact,
            name: typeof body.name === 'string' ? body.name : currentContact.name,
            title: body.title === undefined ? currentContact.title : (body.title as string | null),
            phoneMasked:
              typeof body.phone === 'string'
                ? `${body.phone.slice(0, 3)}****${body.phone.slice(-4)}`
                : currentContact.phoneMasked,
            version: currentContact.version + 1,
          };
          return jsonResponse({ contact: currentContact });
        }
        return jsonResponse({});
      }),
    );

    render(<AccountsPage onOpenBlueprint={() => {}} />);
    await screen.findByText('示例声学研究院');

    // Open drawer
    const row = screen.getByRole('button', { name: '示例声学研究院' }).closest('tr')!;
    fireEvent.click(row);
    await screen.findByText('AI 10 秒近况速览');

    // 1. Reveal plaintext (old phone)
    const contactCard = screen.getByText('示例工程师').closest('[data-contact-id="301"]') as HTMLElement;
    fireEvent.click(within(contactCard).getByRole('button', { name: '查看明文' }));
    await within(contactCard).findByText(oldPhone);

    // 2. Edit phone to newPhone and save (via overflow menu)
    fireEvent.keyDown(within(contactCard).getByRole('button', { name: '更多操作 示例工程师' }), { key: 'Enter' });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '编辑' }));
    const phoneInput = within(contactCard).getByLabelText('新手机号（留空不改）') as HTMLInputElement;
    expect(phoneInput.value).toBe('');
    fireEvent.change(phoneInput, { target: { value: newPhone } });
    fireEvent.click(within(contactCard).getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(within(contactCard).getByText('138****0999')).toBeTruthy();
    });
    expect(within(contactCard).queryByText(oldPhone)).toBeNull();
    expect(updatePayloads).toHaveLength(1);
    expect(updatePayloads[0]).toMatchObject({
      contactId: '301',
      version: 1,
      phone: newPhone,
    });
    expect(updatePayloads[0].email).toBeUndefined();
    expect(updatePayloads[0].imHandle).toBeUndefined();

    // 3. Edit title only and save — must not write back old phone/email/imHandle
    fireEvent.keyDown(within(contactCard).getByRole('button', { name: '更多操作 示例工程师' }), { key: 'Enter' });
    fireEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: '编辑' }));
    const titleInput = within(contactCard).getByLabelText('职位') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '首席架构师' } });
    fireEvent.click(within(contactCard).getByRole('button', { name: '保存修改' }));

    await waitFor(() => {
      expect(within(contactCard).getByText('首席架构师')).toBeTruthy();
    });
    expect(updatePayloads).toHaveLength(2);
    expect(updatePayloads[1]).toMatchObject({
      contactId: '301',
      version: 2,
      title: '首席架构师',
    });
    expect(updatePayloads[1].phone).toBeUndefined();
    expect(updatePayloads[1].email).toBeUndefined();
    expect(updatePayloads[1].imHandle).toBeUndefined();
    expect(within(contactCard).getByText('138****0999')).toBeTruthy();
  });

  it('never leaks raw user IDs in account ledger, tree, or collaborator drawer when names are absent', async () => {
    const unnamedAccount = makeAccount({
      id: '299',
      accountCode: 'AC-000299',
      name: '示例匿名客户',
      ownerId: '990941',
      ownerName: null,
      createdBy: '990941',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [unnamedAccount] });
        }
        if (url.includes(':accountTree')) {
          return jsonResponse({
            total: 1,
            truncated: false,
            roots: [
              {
                id: '299',
                masked: false,
                signable: true,
                level: 'legal_entity',
                name: '示例匿名客户',
                accounts: [
                  {
                    id: '299',
                    accountCode: 'AC-000299',
                    name: '示例匿名客户',
                    grade: 'B',
                    status: 'active',
                    ownerId: '990941',
                    ownerName: null,
                    ownershipType: 'independent',
                    entityIsolated: false,
                    isolation: null,
                    signable: true,
                  },
                ],
                children: [],
              },
            ],
          });
        }
        if (url.includes(':getAccount')) {
          return jsonResponse({
            account: unnamedAccount,
            parent: null,
            collaborators: [{ userId: '990942', userName: null, accessLevel: 'readonly' }],
            partners: [],
          });
        }
        if (url.includes(':listContacts')) {
          return jsonResponse({ accountId: '299', total: 0, items: [] });
        }
        return jsonResponse({});
      }),
    );

    render(<AccountsPage onOpenBlueprint={() => {}} />);
    await screen.findByText('示例匿名客户');
    expect(document.body.textContent).not.toMatch(/负责人 #|成员 #/);
    expect(screen.getByText('待指定')).toBeTruthy();

    // Open drawer and check collaborator label
    const row = screen.getByRole('button', { name: '示例匿名客户' }).closest('tr')!;
    fireEvent.click(row);
    await screen.findByText(/待指定 · 只读协作/);
    expect(document.body.textContent).not.toMatch(/负责人 #|成员 #/);

    // Switch to group tree view
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('tab', { name: '集团树视图' }));
    await screen.findByText('集团 → BG → BU → 签约法人');
    expect(document.body.textContent).not.toMatch(/负责人 #|成员 #/);
    expect(document.body.textContent).not.toMatch(/99094[12]/);
  });

  function serve(items: AccountRecord[], contacts: ContactRecord[] = []) {
    const requested: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      requested.push(url);
      if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
      if (url.includes(':access')) return jsonResponse(makeAccess());
      if (url.includes(':listAccounts')) {
        const segment = new URL(url, 'http://localhost').searchParams.get('segment');
        return jsonResponse({
          view: 'personal', page: 1, pageSize: 50, total: segment ? 1 : 80, items: segment ? items.slice(0, 1) : items,
          counts: { all: 80, key: 12, stale: 7, protected: 3 },
        });
      }
      if (url.includes(':getAccount')) return jsonResponse({ account: items[0], parent: null, collaborators: [], partners: [] });
      if (url.includes(':listContacts')) return jsonResponse({ accountId: '201', total: contacts.length, items: contacts });
      return jsonResponse({});
    }));
    return requested;
  }

  it('keeps two rows above the ledger, with the filters folded and no list or card toggle', async () => {
    serve([makeAccount()]);
    render(<AccountsPage onOpenBlueprint={() => {}} />);
    await screen.findByRole('button', { name: '示例声学研究院' });
    const perspective = screen.getByRole('tablist', { name: '客户视角切换' });
    const mode = screen.getByRole('tablist', { name: '展示模式切换' });
    expect(within(perspective).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['我的客户', '管理视角']);
    expect(within(mode).getAllByRole('tab').map(tab => tab.textContent)).toEqual(['极简列表', '集团树视图']);
    expect(document.querySelector('.sw-view-mode-toggle')).toBeNull();
    expect(document.querySelector('select')).toBeNull();

    const toggle = screen.getByRole('button', { name: '筛选' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('客户等级筛选')).toBeNull();
    expect(screen.queryByText('保存当前视图')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    for (const label of ['客户等级筛选', '股权类型筛选', '产线筛选', '跟进时间段筛选']) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: /保存当前视图/ })).toBeTruthy();
    expect(document.querySelector('select')).toBeNull();
  });

  it('asks the server for a quick filter and shows the counts of all four', async () => {
    const requested = serve([makeAccount(), makeAccount({ id: '202', name: '示例第二客户' })]);
    render(<AccountsPage onOpenBlueprint={() => {}} />);
    await screen.findByRole('button', { name: '示例第二客户' });
    const bar = document.querySelector('[data-slot="accounts-toolbar"]') as HTMLElement;
    for (const [label, count] of [['全部客户', '80'], ['重点客户', '12'], ['14天未跟进', '7'], ['730天保护', '3']]) {
      expect(within(bar).getByText(label).closest('button')!.textContent).toContain(count);
    }
    expect(screen.getByText('已显示前 2 家，共 80 家，可搜索或筛选缩小范围。')).toBeTruthy();
    fireEvent.click(within(bar).getByText('14天未跟进'));
    await waitFor(() => expect(screen.queryByRole('button', { name: '示例第二客户' })).toBeNull());
    expect(requested.some(url => url.includes(':listAccounts') && url.includes('segment=stale'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '重置' }));
    expect(await screen.findByRole('button', { name: '示例第二客户' })).toBeTruthy();
  });

  it('fills five columns with two lines of plain words and no internal code', async () => {
    serve([
      makeAccount({
        accountCode: 'AC-EF55D6982FAD0BC2', parentGroupId: '100', partnerKinds: ['integrator'], lastFollowAt: daysAgo(3),
        lastNote: '已确认测试方案', openDeals: { count: 2, amount: 560_000 },
      }),
      makeAccount({
        id: '202', accountCode: 'AC-0123456789ABCDEF', name: '示例沉默客户', erpBpCode: null, lastFollowAt: null, createdAt: daysAgo(20),
        erpSummary: { ...makeAccount().erpSummary, bpCode: null, historicalDealAmount: 0, activeDealCount: 0, poolLocks: [] },
      }),
    ]);
    render(<AccountsPage onOpenBlueprint={() => {}} />);
    const cells = async (name: string) => {
      const row = (await screen.findByRole('button', { name })).closest('tr')!;
      return within(row).getAllByRole('cell').slice(1);
    };
    const lines = (cell: HTMLElement) => [...(cell.querySelector('.sw-crm-cell-stack')?.children ?? [cell])].map(line => line.textContent);
    expect((await cells('示例声学研究院')).map(lines)).toEqual([
      ['示例声学研究院', 'A 级 · 所属集团 BU · 挂代采集成商'],
      ['730 天成交保护', 'ERP BP-201'],
      ['¥150 万', '在途 2 笔 · ¥56 万'],
      ['3 天前 · 已确认测试方案', '工业精密检测线'],
      ['示例销售'],
    ]);
    expect((await cells('示例沉默客户')).map(lines)).toEqual([
      ['示例沉默客户', 'A 级 · 全资子公司'],
      ['20 天未跟进'],
      ['暂无成交', '暂无在途商机'],
      ['暂无跟进记录', '工业精密检测线'],
      ['示例销售'],
    ]);
    expect(document.body.textContent).not.toMatch(/AC-[0-9A-F]{6}|¥0/);
  });

  it('names identity, health and open deals the same way everywhere', () => {
    const base = makeAccount({ lastFollowAt: daysAgo(1) });
    const erp = { ...base.erpSummary, poolLocks: [] };
    expect(formatAccountIdentity({ ...base, isGroup: true })).toBe('A 级 · 集团母档 · 不可直接签约');
    expect(formatAccountIdentity({ ...base, ownershipType: 'joint_venture', isolation: 'joint_venture' })).toBe('A 级 · 合资隔离');
    expect(accountHealth({ ...base, erpSummary: erp })).toEqual({ tone: 'ok', label: '正常跟进' });
    expect(accountHealth(base)).toEqual({ tone: 'info', label: '730 天成交保护' });
    expect(accountHealth({ ...base, erpSummary: erp, lastFollowAt: daysAgo(14) })).toEqual({ tone: 'warn', label: '14 天未跟进' });
    expect(accountHealth({ ...base, lastFollowAt: daysAgo(15) }).label).toBe('15 天未跟进 · 730 天成交保护');
    expect(formatLatestFollow({ lastFollowAt: null })).toBeNull();
    expect(formatOpenDeals(base)).toBe('在途 4 笔');
  });

  it('stars a customer for the confirmed member of this browser only', async () => {
    const holder = window as unknown as { __SW_WORKBENCH_SHELL__?: Record<string, unknown> };
    const shell = holder.__SW_WORKBENCH_SHELL__ as Record<string, unknown>;
    let viewer = { viewerKey: 'member-a' };
    const former = Object.getOwnPropertyDescriptor(shell, 'viewerV1');
    Object.defineProperty(shell, 'viewerV1', {
      configurable: true, writable: true, value: { getSnapshot: () => viewer, subscribe: () => () => {} },
    });
    try {
      serve([makeAccount()]);
      const first = render(<AccountsPage onOpenBlueprint={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: '收藏 示例声学研究院' }));
      expect(screen.getByRole('button', { name: '取消收藏 示例声学研究院' }).getAttribute('aria-pressed')).toBe('true');
      // The star is not a click on the row.
      expect(screen.queryByText('AI 10 秒近况速览')).toBeNull();
      first.unmount();
      const second = render(<AccountsPage onOpenBlueprint={() => {}} />);
      expect(await screen.findByRole('button', { name: '取消收藏 示例声学研究院' })).toBeTruthy();
      second.unmount();
      viewer = { viewerKey: 'member-b' };
      render(<AccountsPage onOpenBlueprint={() => {}} />);
      expect(await screen.findByRole('button', { name: '收藏 示例声学研究院' })).toBeTruthy();
    } finally {
      if (former) Object.defineProperty(shell, 'viewerV1', former);
      else delete shell.viewerV1;
    }
  });

  it('shows known contact data only and offers to add the rest', async () => {
    serve([makeAccount()], [makeContact({ imHandleMasked: null, emailMasked: null }),
      makeContact({ id: '302', name: '示例空白联系人', phoneMasked: null, imHandleMasked: null, emailMasked: null })]);
    render(<AccountsPage onOpenBlueprint={() => {}} />);
    fireEvent.click((await screen.findByRole('button', { name: '示例声学研究院' })).closest('tr')!);
    const card = (await screen.findByText('示例工程师')).closest('[data-contact-id="301"]') as HTMLElement;
    expect([...card.querySelectorAll('dt')].map(term => term.textContent)).toEqual(['手机']);
    expect(card.querySelector('dd')?.style.whiteSpace).toBe('nowrap');
    expect(card.querySelector('dd')?.style.fontVariantNumeric).toBe('tabular-nums');
    const blank = document.querySelector('[data-contact-id="302"]') as HTMLElement;
    expect(blank.querySelector('dl')).toBeNull();
    expect(within(blank).queryByRole('button', { name: '查看明文' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/未填写|AC-000201/);
    fireEvent.click(within(blank).getByRole('button', { name: '+ 补充联系方式' }));
    expect(within(blank).getByLabelText('新手机号（留空不改）')).toBeTruthy();
  });

  it('gives the cockpit its own address and follows the back button', async () => {
    serve([makeAccount()]);
    window.history.replaceState({}, '', '/crm/accounts?previewUserId=5');
    render(<AccountsPage onOpenBlueprint={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: '示例声学研究院' }));
    await screen.findByText('核心属性');
    expect(window.location.pathname).toBe('/crm/accounts/201');
    expect(window.location.search).toContain('previewUserId=5');
    expect(document.body.textContent).not.toMatch(/未填写|AC-000201/);
    window.history.back();
    expect(await screen.findByRole('button', { name: '示例声学研究院' })).toBeTruthy();
    expect(window.location.pathname).toBe('/crm/accounts');
    expect(screen.queryByText('核心属性')).toBeNull();
  });

  it('renders 3-column panorama with wide AI summary + ask, inline core properties, quick follow-up, 5-tab single-badge timeline, open deals 5-step bar, and parent jump', async () => {
    const childAccount = makeAccount({
      id: '201',
      name: '示例声学研究院',
      legalEntityName: '示例声学研究所有限公司',
      parentGroupId: '100',
      bgName: '智能传感事业群',
      buName: '工业检测 BU',
      ownershipType: 'wholly_owned',
      productLine: 'line_alpha',
      ownerName: '示例销售',
      lastFollowAt: daysAgo(2),
      lastNote: '已同步技术规格书。',
      lastNoteBy: '示例销售',
    });
    const parentGroup = makeAccount({
      id: '100',
      name: '示例声学集团',
      legalEntityName: '示例声学集团',
      parentGroupId: null,
      isGroup: true,
      bgName: null,
      buName: null,
      lastFollowAt: daysAgo(20),
      erpSummary: { ...makeAccount().erpSummary, poolLocks: [], receivable180d: undefined },
    });

    const requested: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        requested.push(url);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [childAccount] });
        }
        if (url.includes(':getAccount') && url.includes('accountId=100')) {
          return jsonResponse({ account: parentGroup, parent: null, collaborators: [], partners: [] });
        }
        if (url.includes(':getAccount')) {
          return jsonResponse({
            account: childAccount,
            parent: { id: '100', name: '示例声学集团', masked: false },
            collaborators: [],
            partners: [
              {
                partnerId: '501',
                kind: 'integrator',
                notes: '核心集成商',
                partner: { id: '501', name: '示例集成伙伴', masked: false },
              },
            ],
          });
        }
        if (url.includes(':listContacts')) {
          return jsonResponse({
            accountId: url.includes('accountId=100') ? '100' : '201',
            total: url.includes('accountId=100') ? 0 : 1,
            items: url.includes('accountId=100') ? [] : [makeContact()],
          });
        }
        if (url.includes(':listDeals')) {
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 20,
            total: 1,
            items: [
              {
                id: '601',
                dealCode: 'OP-601',
                name: '产线声学测试升级项目',
                accountId: '201',
                sourceLeadId: null,
                ownerId: '10',
                ownerName: '示例销售',
                department: '华东大区',
                team: '一组',
                region: 'cn-east',
                productLine: 'line_alpha',
                amount: 1_280_000,
                weightedAmount: 512_000,
                stage: 'solution',
                probability: 40,
                expectedEndDate: '2026-12-30T00:00:00.000Z',
                stageEnteredAt: daysAgo(4),
                nextAction: '确认治具交期',
                nextActionDueAt: null,
                controlLevel: 'department',
                priorityGrade: 'A',
                isKeyDeal: true,
                strategicTags: [],
                milestones: [],
                attachments: [],
                aiScore: 82,
                aiScoreFactors: [],
                requirementSummary: null,
                winLossReason: null,
                reviewSummary: null,
                contractAmount: null,
                orderNo: null,
                closedAt: null,
                version: 1,
                createdBy: '10',
                createdAt: daysAgo(10),
                updatedAt: daysAgo(1),
                health: { stageWorkdays: 4, stagnant: false, closing: true },
                openBlockerCount: 1,
              },
            ],
          });
        }
        if (url.includes(':timeline')) {
          return jsonResponse({
            accountId: '201',
            items: [
              {
                eventKey: 'wp:wpd_test',
                source: 'note',
                kind: 'wp_followup',
                dealId: null,
                actorId: '10',
                actorName: '示例销售',
                at: new Date().toISOString(),
                note: '工作伙伴留痕：已完成报价沟通。',
                followupId: '9001',
                canUndo: true,
              },
            ],
          });
        }
        if (url.includes(':askAccountAi')) {
          return jsonResponse({
            accountId: '201',
            answer: '当前有 1 笔在途商机与 1 项未决卡点，处于 730 天保护期内。',
            source: 'local',
            sourcesCount: 4,
            generatedAt: new Date().toISOString(),
          });
        }
        if (url.includes(':addTimelineNote')) {
          const body = init?.body ? JSON.parse(String(init.body)) : {};
          return jsonResponse({ accountId: '201', eventKey: body.eventKey ?? 'k1', replayed: false });
        }
        if (url.includes(':undoPartnerFollowup')) {
          return jsonResponse({ status: 'undone', followup_id: '9001', draft_id: 'wpd_test' });
        }
        return jsonResponse({});
      }),
    );

    window.history.replaceState({}, '', '/crm/accounts/201');
    try {
      render(<AccountsPage onOpenBlueprint={() => {}} />);
      await screen.findByText('核心属性');

      // 1. Wide AI 10-second summary lives in RecordFocusBanner with evidence toggle & ask bar
      const aiPanel = document.querySelector('[data-slot="account-ai-summary"]') as HTMLElement;
      expect(aiPanel).toBeTruthy();
      expect(aiPanel.querySelector('[data-slot="record-focus-banner"]')).toBeTruthy();
      expect(within(aiPanel).getByText('AI 10 秒近况速览')).toBeTruthy();
      fireEvent.click(within(aiPanel).getByRole('button', { name: /依据来源/ }));
      expect(document.querySelector('[data-slot="account-ai-evidence"]')).toBeTruthy();

      fireEvent.change(within(aiPanel).getByLabelText('向 AI 追问该客户'), { target: { value: '未决卡点' } });
      fireEvent.click(within(aiPanel).getByRole('button', { name: '提问' }));
      await screen.findByText(/当前有 1 笔在途商机与 1 项未决卡点/);

      // 2. Quick follow-up writes to timeline with sole primary button
      const followupBox = document.querySelector('[data-slot="account-quick-followup"]') as HTMLElement;
      const primaryBtn = within(followupBox).getByRole('button', { name: '记入时间轴' });
      expect(primaryBtn.getAttribute('data-variant')).toBe('default');
      fireEvent.change(within(followupBox).getByLabelText('快捷记跟进'), { target: { value: '客户已确认二期预算' } });
      fireEvent.click(primaryBtn);
      await screen.findByText('已记入统一时间轴并刷新末次跟进时间。');

      // 3. Left column v2 primitives: RecordMiniMetrics, RecordQuickActions, RecordPropertyGroup & InlineStatusSelect
      expect(document.querySelector('[data-slot="record-mini-metrics"]')).toBeTruthy();
      expect(document.querySelector('[data-slot="record-quick-actions"]')).toBeTruthy();
      const basicInfo = document.querySelector('[data-slot="account-basic-info"]') as HTMLElement;
      expect(basicInfo).toBeTruthy();
      expect(basicInfo.querySelector('[data-slot="record-property-group"]')).toBeTruthy();
      expect(basicInfo.classList.contains('sw-crm-kv-grid')).toBe(false);
      expect(within(basicInfo).getByRole('button', { name: '切换客户状态' })).toBeTruthy();
      expect([...basicInfo.querySelectorAll('dt')].map(el => el.textContent)).toEqual([
        '客户分级',
        '上级集团',
        '所属组织',
        '股权与产线',
        '负责人',
        '付款账期',
        '核心适配产线',
        '末次跟进',
        '签约法人',
      ]);
      expect(within(basicInfo).getByText('智能传感事业群 / 工业检测 BU')).toBeTruthy();
      expect(within(basicInfo).getByText('全资子公司 · 工业精密检测线')).toBeTruthy();
      expect(within(basicInfo).getByText('示例销售')).toBeTruthy();
      expect(within(basicInfo).getByText('示例声学研究所有限公司')).toBeTruthy();

      // 4. Right column: collapsible toggle preserves tree nodes, Open Deals with read-only RecordDetailStepper & 3-tier entity tree
      const dealsSection = document.querySelector('[data-slot="account-open-deals-section"]') as HTMLElement;
      expect(dealsSection).toBeTruthy();
      expect(within(dealsSection).getByText('在跟商机')).toBeTruthy();
      const dealLink = within(dealsSection).getByRole('link', { name: '产线声学测试升级项目' });
      expect(dealLink.getAttribute('href')).toBe('/crm/deals/601');
      expect(within(dealsSection).getByText('¥128万')).toBeTruthy();
      expect(within(dealsSection).getByText('方案技术 · 停留 4 天')).toBeTruthy();
      const miniStepper = dealsSection.querySelector('[data-slot="record-detail-stepper"][data-readonly="true"]') as HTMLElement;
      expect(miniStepper).toBeTruthy();
      expect([...miniStepper.querySelectorAll('.sw-rc-lifecycle-label')].map(el => el.textContent)).toEqual([
        '初步', '需求', '方案', '样机', '商务',
      ]);

      const treeSection = document.querySelector('[data-slot="account-entity-tree-section"]') as HTMLElement;
      expect(treeSection).toBeTruthy();
      expect(within(treeSection).getByText('示例集成伙伴')).toBeTruthy();

      // Collapse & re-expand right column without losing tree nodes
      fireEvent.click(screen.getByRole('button', { name: '收起关联对象' }));
      fireEvent.click(screen.getByRole('button', { name: '展开关联对象' }));
      expect(within(treeSection).getByText('示例集成伙伴')).toBeTruthy();

      // 5. Middle 3 tabs: 360 概况 (ERP penetration) / 在跟商机 / 互动时间轴 (TimelineList + filters + 30-min undo)
      expect(screen.getByRole('tab', { name: /360 概况/ })).toBeTruthy();
      expect(screen.getByRole('tab', { name: /在跟商机/ })).toBeTruthy();
      const timelineTab = screen.getByRole('tab', { name: /互动时间轴/ });
      expect(timelineTab).toBeTruthy();
      const erpSection = document.querySelector('[data-slot="account-erp-penetration"]') as HTMLElement;
      expect(erpSection).toBeTruthy();
      expect(within(erpSection).getByText('近 180 天应收')).toBeTruthy();
      expect(within(erpSection).getByText('¥32 万')).toBeTruthy();

      fireEvent.mouseDown(timelineTab, { button: 0 });
      fireEvent.click(timelineTab);
      const timeline = await waitFor(() => {
        const el = document.querySelector('[data-slot="timeline-list"]') as HTMLElement | null;
        expect(el).toBeTruthy();
        return el!;
      });
      for (const filterLabel of ['全部动态', '客户跟进', '工作伙伴留痕', '商机推进', '外部订单']) {
        expect(screen.getByRole('button', { name: new RegExp(filterLabel) })).toBeTruthy();
      }
      fireEvent.click(within(timeline).getByRole('button', { name: '30 分钟内撤回' }));
      await screen.findByText(/已撤回该条工作伙伴留痕/);

      // 6. Clicking parent group link navigates straight to parent group panorama
      const parentLink = within(basicInfo).getByRole('link', { name: '示例声学集团 →' });
      expect(parentLink.getAttribute('href')).toBe('/crm/accounts/100');
      fireEvent.click(parentLink);

      await waitFor(() => {
        expect(window.location.pathname).toBe('/crm/accounts/100');
        expect(requested.some(url => url.includes(':getAccount') && url.includes('accountId=100'))).toBe(true);
      });

      // On parent group: legalEntityName === name so '签约法人' is hidden, and stale risk insight is shown
      const parentBasicInfo = await waitFor(() => {
        const el = document.querySelector('[data-slot="account-basic-info"]') as HTMLElement | null;
        expect(el).toBeTruthy();
        expect(screen.getByRole('heading', { name: '示例声学集团' })).toBeTruthy();
        return el!;
      });
      expect([...parentBasicInfo.querySelectorAll('dt')].map(el => el.textContent)).not.toContain('签约法人');
      const riskEl = document.querySelector('[data-slot="full-detail-risk-insight"]') as HTMLElement;
      expect(riskEl).toBeTruthy();
      expect(riskEl.textContent).toContain('存在回流公海风险');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('evaluates buildAccountRiskInsight only for real business risks', () => {
    const healthy = makeAccount({ lastFollowAt: daysAgo(2), isolation: null });
    expect(buildAccountRiskInsight(healthy, [makeContact()])).toBeNull();

    const staleUnprotected = makeAccount({
      lastFollowAt: daysAgo(18),
      erpSummary: { ...makeAccount().erpSummary, poolLocks: [] },
    });
    expect(buildAccountRiskInsight(staleUnprotected)).toContain('存在回流公海风险');

    const staleProtected = makeAccount({ lastFollowAt: daysAgo(18) });
    expect(buildAccountRiskInsight(staleProtected)).toContain('未跟进');

    const allDeparted = makeAccount({ lastFollowAt: daysAgo(2) });
    expect(buildAccountRiskInsight(allDeparted, [makeContact({ isDeparted: true })])).toContain('均已离职');

    const isolated = makeAccount({ lastFollowAt: daysAgo(2), isolation: 'joint_venture' });
    expect(buildAccountRiskInsight(isolated, [makeContact()])).toContain('合资隔离');

    const inactiveWithDeals = makeAccount({ status: 'inactive' });
    expect(buildAccountRiskInsight(inactiveWithDeals)).toContain('仍有在途商机');

    const inactiveNoDeals = makeAccount({
      status: 'inactive',
      erpSummary: { ...makeAccount().erpSummary, activeDealCount: 0 },
      openDeals: null,
    });
    expect(buildAccountRiskInsight(inactiveNoDeals)).toBeNull();
  });

  it('deduplicates entity tree strictly by account.id, preserves same-name different-id entities, stops cycles, and keeps group/isolation badges', () => {
    const current = makeAccount({ id: '201', name: '示例华东制造' });
    const leaf201 = {
      id: '201',
      accountCode: 'AC-000201',
      name: '示例华东制造',
      grade: 'A' as const,
      status: 'active' as const,
      ownerId: '10',
      ownershipType: 'joint_venture' as const,
      entityIsolated: true,
      isolation: 'joint_venture' as const,
      signable: true,
    };
    const sameNameDifferentId = {
      id: '202',
      accountCode: 'AC-000202',
      name: '示例华东制造',
      grade: 'B' as const,
      status: 'active' as const,
      ownerId: '10',
      ownershipType: 'wholly_owned' as const,
      entityIsolated: false,
      isolation: null,
      signable: true,
    };
    const unauthorizedLeaf = {
      id: '999',
      accountCode: 'AC-000999',
      name: '无权可见主体',
      grade: 'C' as const,
      status: 'active' as const,
      ownerId: '88',
      ownershipType: 'independent' as const,
      entityIsolated: false,
      isolation: null,
      signable: true,
    };

    const roots: AccountTreeResponse['roots'] = [
      {
        id: '100',
        masked: false,
        signable: false,
        level: 'group',
        name: '示例母集团',
        accounts: [
          {
            id: '100',
            accountCode: 'AC-000100',
            name: '示例母集团',
            grade: 'A',
            status: 'active',
            ownerId: '10',
            ownershipType: 'wholly_owned',
            entityIsolated: false,
            isolation: null,
            signable: false,
          },
        ],
        children: [
          {
            level: 'bg',
            name: '智能装备 BG',
            accounts: [],
            children: [
              {
                level: 'bu',
                name: '测试 BU',
                accounts: [leaf201, sameNameDifferentId],
                children: [
                  // Ancestor back-edge to group 100 and self 201 must not cause infinite loop
                  {
                    level: 'legal_entity',
                    name: '示例母集团',
                    accounts: [
                      {
                        id: '100',
                        accountCode: 'AC-000100',
                        name: '示例母集团',
                        grade: 'A',
                        status: 'active',
                        ownerId: '10',
                        ownershipType: 'wholly_owned',
                        entityIsolated: false,
                        isolation: null,
                        signable: false,
                      },
                    ],
                    children: [],
                  },
                ],
              },
            ],
          },
          // Multi-path reflow referencing leaf201 again + unauthorized leaf999
          {
            level: 'bg',
            name: '代采协作 BG',
            accounts: [],
            children: [
              {
                level: 'bu',
                name: '联合交付 BU',
                accounts: [leaf201, unauthorizedLeaf],
                children: [],
              },
            ],
          },
        ],
      },
    ];

    const items = buildAccountEntityTree(current, null, roots, {
      visibleAccountIds: new Set(['100', '201', '202']),
    });

    // Unauthorized account pruned
    expect(items.some(item => item.accountId === '999')).toBe(false);
    // Group tagged non-signable
    expect(items.find(item => item.accountId === '100')?.tag).toBe('集团·不可签约');
    // Same-name different-ID entities BOTH preserved as primary entities
    const primary201 = items.filter(item => item.accountId === '201' && !item.isReference);
    const primary202 = items.filter(item => item.accountId === '202' && !item.isReference);
    expect(primary201).toHaveLength(1);
    expect(primary201[0].tag).toBe('合资隔离');
    expect(primary202).toHaveLength(1);
    expect(primary202[0].name).toBe('示例华东制造');
    // Second occurrence of 201 becomes a reference jump preserving relation label
    const refs201 = items.filter(item => item.accountId === '201' && item.isReference);
    expect(refs201).toHaveLength(1);
    expect(refs201[0].relationLabel).toBe('业务单元引用');

    // Timeline deduplicates by eventKey
    const timeline = buildAccountTimeline(current, null, [], [
      {
        eventKey: 'dup-key-1',
        source: 'note',
        kind: 'note',
        dealId: null,
        actorId: '10',
        actorName: '示例销售',
        at: '2026-12-20T08:00:00.000Z',
        note: '第一条记录',
      },
      {
        eventKey: 'dup-key-1',
        source: 'note',
        kind: 'note',
        dealId: null,
        actorId: '10',
        actorName: '示例销售',
        at: '2026-12-20T08:00:00.000Z',
        note: '重复键应被去重',
      },
    ]);
    expect(timeline.filter(item => item.id === 'srv-dup-key-1')).toHaveLength(1);
  });

  it('enforces full read-only mode for crm_global_viewer with zero write/star/reveal/copy controls and zero POST requests', async () => {
    const account = makeAccount({ id: '201', name: '示例全量只读客户' });
    const postCalls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === 'POST') postCalls.push(url);
        if (url.includes(':leadMetadata')) {
          return jsonResponse(makeMetadata({ roles: ['crm_global_viewer'], views: ['management'] }));
        }
        if (url.includes(':access')) {
          return jsonResponse(makeAccess({ roles: ['crm_global_viewer'], readOnly: true }));
        }
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'management', page: 1, pageSize: 50, total: 1, items: [account] });
        }
        if (url.includes(':getAccount')) {
          return jsonResponse({ account, parent: null, collaborators: [], partners: [] });
        }
        if (url.includes(':listContacts')) {
          return jsonResponse({ accountId: '201', total: 1, items: [makeContact()] });
        }
        if (url.includes(':listDeals')) {
          return jsonResponse({ view: 'management', page: 1, pageSize: 20, total: 0, items: [] });
        }
        return jsonResponse({});
      }),
    );

    window.history.replaceState({}, '', '/crm/accounts/201');
    try {
      render(<AccountsPage onOpenBlueprint={() => {}} />);
      await screen.findByText('核心属性');

      // Zero write / edit / star / follow-up / deal / blocker / reveal / copy / AI-ask controls
      expect(screen.queryByRole('button', { name: /收藏/ })).toBeNull();
      expect(screen.queryByRole('button', { name: '记跟进' })).toBeNull();
      expect(screen.queryByRole('button', { name: '建商机' })).toBeNull();
      expect(screen.queryByRole('button', { name: '挂卡点' })).toBeNull();
      expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull();
      expect(screen.queryByRole('button', { name: '记入时间轴' })).toBeNull();
      expect(screen.queryByRole('button', { name: '切换客户状态' })).toBeNull();
      expect(screen.queryByRole('button', { name: '查看明文' })).toBeNull();
      expect(screen.queryByRole('button', { name: '复制' })).toBeNull();
      expect(screen.queryByRole('button', { name: '+ 添加联系人' })).toBeNull();
      expect(screen.queryByLabelText('向 AI 追问该客户')).toBeNull();

      // Masked contact remains visible without plaintext PII
      expect(screen.getByText('138****0301')).toBeTruthy();
      expect(postCalls).toHaveLength(0);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('degrades AI ask to local summary on 500 and refuses contact copy when audit check fails', async () => {
    const account = makeAccount({ id: '201', name: '示例降级验证客户' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':listAccounts')) {
          return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, items: [account] });
        }
        if (url.includes(':getAccount')) {
          return jsonResponse({ account, parent: null, collaborators: [], partners: [] });
        }
        if (url.includes(':listContacts')) {
          return jsonResponse({ accountId: '201', total: 1, items: [makeContact()] });
        }
        if (url.includes(':askAccountAi')) {
          return jsonResponse({ error: { code: 'AI_NOT_CONFIGURED' } }, 500);
        }
        if (url.includes(':revealContact')) {
          return jsonResponse({ error: { code: 'CRM_ACCESS_DENIED' } }, 403);
        }
        return jsonResponse({});
      }),
    );

    window.history.replaceState({}, '', '/crm/accounts/201');
    try {
      render(<AccountsPage onOpenBlueprint={() => {}} />);
      await screen.findByText('核心属性');

      // AI ask degrades gracefully to local summary on 500
      const aiPanel = document.querySelector('[data-slot="account-ai-summary"]') as HTMLElement;
      fireEvent.change(within(aiPanel).getByLabelText('向 AI 追问该客户'), { target: { value: '账期情况' } });
      fireEvent.click(within(aiPanel).getByRole('button', { name: '提问' }));
      await screen.findByText(/本地摘要（AI 服务未配置或暂不可用，已自动降级）/);

      // Audited contact copy fails cleanly when revealContact returns 403
      const contactCard = screen.getByText('示例工程师').closest('[data-contact-id="301"]') as HTMLElement;
      fireEvent.click(within(contactCard).getByRole('button', { name: '复制' }));
      await screen.findByText(/当前账号暂无访问销售线索的权限/);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});
