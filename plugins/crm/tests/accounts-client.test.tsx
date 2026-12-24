// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LEAD_GRADES, LEAD_STAGES, STAGE_TRANSITIONS } from '../src/shared/lead-domain';
import { AccountsPage } from '../src/client/AccountsPage';
import { buildHierarchyTreeNodes, parseContactCardText } from '../src/client/account-helpers';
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

const makePhone = (n: number) => ['138', '0000', String(n).padStart(4, '0')].join('');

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
    name: '华科声学研究院',
    legalEntityName: '华科声学研究所有限公司',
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
    ownerName: '陈明',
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
    name: '赵工',
    title: '研发总监',
    department: '技术部',
    decisionRole: '技术评估',
    phoneMasked: '138****0301',
    emailMasked: 'z***@example.com',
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
        name: '星辰产业集团',
        accounts: [
          {
            id: '100',
            accountCode: 'AC-000100',
            name: '星辰产业集团',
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
            name: '星辰制造华东有限公司',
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
                        name: '星辰制造华东有限公司',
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
        name: '江南理工声学实验室',
        accounts: [
          {
            id: '202',
            accountCode: 'AC-000202',
            name: '江南理工声学实验室',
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
    delete (globalThis as unknown as { __WORKBENCH_ORG__?: unknown }).__WORKBENCH_ORG__;
  });

  it('renders 5-column ledger with Chinese product line labels, debounced dedup on create, and bulk transfer/export', async () => {
    const accounts: AccountRecord[] = [
      makeAccount({ id: '201', accountCode: 'AC-000201', name: '华科声学研究院', productLine: 'line_alpha' }),
      makeAccount({
        id: '202',
        accountCode: 'AC-000202',
        name: '江南理工声学实验室',
        legalEntityName: '江南理工大学',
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
                references: [{ id: '201', accountCode: 'AC-000201', name: '华科声学研究院' }],
              },
            ],
          });
        }
        if (url.includes(':createAccount')) {
          return jsonResponse({
            account: makeAccount({ id: '203', accountCode: 'AC-000203', name: '新锐声学制造' }),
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
            csv: '"客户编号","客户名称"\r\n"AC-000201","华科声学研究院"',
          });
        }
        return jsonResponse({});
      }),
    );

    render(<AccountsPage onOpenBlueprint={() => {}} />);

    // Wait for 5-column ledger
    await screen.findByText('华科声学研究院');
    expect(screen.getByText('客户主体')).toBeTruthy();
    expect(screen.getByText('等级与状态')).toBeTruthy();
    expect(screen.getByText('历史成交与在途商机')).toBeTruthy();
    expect(screen.getByText('末次跟进')).toBeTruthy();
    expect(screen.getByText('负责人')).toBeTruthy();

    // Product line decoded via window.__WORKBENCH_ORG__.ownerLineLabels, never raw underscore
    expect(screen.getByText('工业精密检测线')).toBeTruthy();
    expect(screen.getByText('汽车声学测试线')).toBeTruthy();
    expect(screen.queryByText('line_alpha')).toBeNull();

    // Open "+ 新建客户" and trigger 300ms debounced dedup check
    fireEvent.click(screen.getByRole('button', { name: '+ 新建客户' }));
    const nameInput = screen.getByLabelText('客户名称 *');
    fireEvent.change(nameInput, { target: { value: '华科声学' } });

    await waitFor(
      () => {
        expect(screen.getByText(/检测到疑似重复客户/)).toBeTruthy();
      },
      { timeout: 1500 },
    );
    expect(calls.some(c => c.url.includes(':checkAccountDedup'))).toBe(true);

    // Submit createAccount
    fireEvent.change(nameInput, { target: { value: '新锐声学制造' } });
    fireEvent.click(screen.getByRole('button', { name: '确认建档' }));
    await screen.findByText(/已建档客户「新锐声学制造」/);

    // Multi-select floats BulkActionBar for batch transfer + masked export
    fireEvent.click(screen.getByRole('checkbox', { name: '选择客户 华科声学研究院' }));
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
    await screen.findByText('华科声学研究院');

    fireEvent.click(screen.getByRole('tab', { name: '集团树视图' }));
    await screen.findByText('星辰产业集团');
    expect(screen.getByText('集团·不可签约')).toBeTruthy();
    expect(screen.getByText('智能装备 BG')).toBeTruthy();
    expect(screen.getByText('精密测试 BU')).toBeTruthy();
    expect(screen.getByText('星辰制造华东有限公司')).toBeTruthy();
    expect(screen.getByText('合资隔离')).toBeTruthy();
    expect(screen.getByText('高校隔离')).toBeTruthy();
  });

  it('renders 720px drawer with 3-col contact form (email + paste prefill), audited revealContact, departed styling, merge preview, and collaborator controls', async () => {
    const account1 = makeAccount({ id: '201', name: '华科声学研究院' });
    const account2 = makeAccount({ id: '202', accountCode: 'AC-000202', name: '华科声学华东分部' });
    const contacts: ContactRecord[] = [
      makeContact({ id: '301', name: '赵工' }),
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
            email: 'zhao@example.com',
            imHandle: 'zhao_wx',
          });
        }
        if (url.includes(':createContact')) {
          const created = makeContact({
            id: '303',
            name: String((body as { name?: string })?.name ?? '新联系人'),
            emailMasked: 'l***@example.com',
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
    await screen.findByText('华科声学研究院');

    // Click row (not customer name link) to open 720px drawer
    const row = screen.getByText('AC-000201').closest('tr')!;
    fireEvent.click(row);

    await screen.findByText('AI 10 秒近况速览');
    expect(screen.getByText('近 180 天应收')).toBeTruthy();
    expect(screen.getByText('公海保护标识')).toBeTruthy();

    // Departed contact is preserved and marked
    expect(screen.getByText('离职旧人')).toBeTruthy();
    expect(screen.getByText('已离职')).toBeTruthy();

    // Audited revealContact displays phone, wechat, and email
    const contactCard = screen.getByText('赵工').closest('[data-contact-id="301"]') as HTMLElement;
    fireEvent.click(within(contactCard).getByRole('button', { name: '查看明文' }));
    await screen.findByText('zhao@example.com');
    expect(screen.getByText('zhao_wx')).toBeTruthy();
    expect(calls.some(c => c.url.includes(':revealContact'))).toBe(true);

    // Inline 3-column add contact form with paste card prefill & email
    fireEvent.click(screen.getByRole('button', { name: '+ 添加联系人' }));
    const pasteBox = screen.getByLabelText('粘贴文本/名片预填');
    fireEvent.change(pasteBox, {
      target: { value: `林总监 采购总监\n${makePhone(888)}\nlin@example.com\n微信: lin_wx` },
    });
    fireEvent.click(screen.getByRole('button', { name: '一键解析' }));
    expect((screen.getByLabelText('邮箱') as HTMLInputElement).value).toBe('lin@example.com');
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
    const account = makeAccount({ id: '201', name: '华科声学研究院', version: 1 });
    const latestAccount = makeAccount({ id: '201', name: '华科声学研究院（他人已改）', version: 2 });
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
                partner: { id: '501', name: '启明系统集成', masked: false },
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
    await screen.findByText('华科声学研究院');

    // Click customer name to enter Batch 7B 3-column cockpit
    fireEvent.click(screen.getByRole('button', { name: '华科声学研究院' }));
    await screen.findByText('静态主档与原地编辑');
    expect(screen.getByText('ERP 历史订单与近 180 天应收')).toBeTruthy();
    expect(screen.getByText('启明系统集成')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /全部动态/ })).toBeTruthy();

    // Edit master profile -> hit VERSION_CONFLICT -> auto rollback with friendly Chinese prompt
    fireEvent.click(screen.getByRole('button', { name: '编辑主档' }));
    fireEvent.change(screen.getByLabelText('客户名称'), { target: { value: '我的本地修改' } });
    fireEvent.click(screen.getByRole('button', { name: '保存主档' }));

    await screen.findByText(/该客户档案已被他人更新，已自动回滚为最新数据/);
    expect(screen.getByText('华科声学研究院（他人已改）')).toBeTruthy();

    // Verify parseContactCardText helper directly
    const parsed = parseContactCardText(`周明 声学总监 ${makePhone(777)} zhou@example.com 微信: zhou_im`);
    expect(parsed.email).toBe('zhou@example.com');
    expect(parsed.imHandle).toBe('zhou_im');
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
      await screen.findByText('静态主档与原地编辑');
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
    const account = makeAccount({ id: '201', name: '华科声学研究院' });
    const oldPhone = makePhone(301);
    const newPhone = makePhone(999);
    let currentContact = makeContact({
      id: '301',
      name: '赵工',
      title: '研发总监',
      phoneMasked: '138****0301',
      emailMasked: 'z***@example.com',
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
            email: 'zhao@example.com',
            imHandle: 'zhao_wx',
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
    await screen.findByText('华科声学研究院');

    // Open drawer
    const row = screen.getByText('AC-000201').closest('tr')!;
    fireEvent.click(row);
    await screen.findByText('AI 10 秒近况速览');

    // 1. Reveal plaintext (old phone)
    const contactCard = screen.getByText('赵工').closest('[data-contact-id="301"]') as HTMLElement;
    fireEvent.click(within(contactCard).getByRole('button', { name: '查看明文' }));
    await within(contactCard).findByText(oldPhone);

    // 2. Edit phone to newPhone and save
    fireEvent.click(within(contactCard).getByRole('button', { name: '编辑' }));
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
    fireEvent.click(within(contactCard).getByRole('button', { name: '编辑' }));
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
    const row = screen.getByText('AC-000299').closest('tr')!;
    fireEvent.click(row);
    await screen.findByText(/待指定 · 只读协作/);
    expect(document.body.textContent).not.toMatch(/负责人 #|成员 #/);

    // Switch to group tree view
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('tab', { name: '集团树视图' }));
    await screen.findByText('集团 → BG → BU → 签约法人');
    expect(document.body.textContent).not.toMatch(/负责人 #|成员 #/);
  });
});
