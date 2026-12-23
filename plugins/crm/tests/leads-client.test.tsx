// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LEAD_GRADES, LEAD_STAGES, STAGE_TRANSITIONS } from '../src/shared/lead-domain';
import { LeadsPage } from '../src/client/LeadsPage';
import { resolveScopeLabel } from '../src/client/lead-helpers';
import {
  advanceLeadStage,
  asrExtractLead,
  checkLeadDedup,
  convertLeadToDeal,
  createLead,
  leaderReassignLead,
  marketConfirmLead,
  multimodalCaptureLead,
  registryVerifyLead,
  scoreLeadAction,
  type CrmAccess,
  type LeadAnalyticsResponse,
  type LeadDetailResponse,
  type LeadListResponse,
  type LeadMetadata,
  type LeadRecord,
  type StageBoardResponse,
} from '../src/client/api';

const makePhone = (n: number) => ['139', '0000', String(n).padStart(4, '0')].join('');

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeLead(overrides: Partial<LeadRecord> = {}): LeadRecord {
  return {
    id: '101',
    leadCode: 'LD-000101',
    company: '星海精密制造有限公司',
    contactName: '林工',
    phone: '139****0101',
    source: '官网咨询',
    proxyPurchase: false,
    designatedBrand: null,
    terminalCompany: null,
    region: 'cn-east',
    productLine: 'laser',
    department: '华东大区',
    team: '一组',
    ownerId: '10',
    leaderId: '20',
    createdBy: '10',
    status: 'pending_triage',
    intent: 'high',
    nextFollowAt: '2026-12-28T08:00:00.000Z',
    needsConfirmation: [],
    registryStatus: 'unverified',
    score: 80,
    grade: 'A',
    factors: [
      { key: 'intent', label: '采购意向', weight: 30, points: 30, reason: '意向明确' },
      { key: 'phone', label: '联系方式', weight: 20, points: 20, reason: '手机号有效' },
      { key: 'registry', label: '主体核验', weight: 20, points: 0, reason: '主体尚未核验通过' },
    ],
    dealId: null,
    version: 1,
    statusChangedAt: '2026-12-20T08:00:00.000Z',
    createdAt: '2026-12-20T08:00:00.000Z',
    updatedAt: '2026-12-20T08:00:00.000Z',
    overdue: false,
    reviewCount: 0,
    ...overrides,
  };
}

function makeMetadata(overrides: Partial<LeadMetadata> = {}): LeadMetadata {
  return {
    productLines: ['laser', 'sensor'],
    region: 'cn-east',
    roles: ['crm_admin', 'crm_marketing', 'crm_team_lead', 'crm_sales'],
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
    roles: ['crm_admin', 'crm_marketing', 'crm_team_lead', 'crm_sales'],
    productLines: ['laser', 'sensor'],
    readOnly: false,
    ...overrides,
  };
}

function makeBoard(items: LeadRecord[]): StageBoardResponse {
  return {
    view: 'personal',
    stages: LEAD_STAGES.map(stage => {
      const stageItems = items.filter(item => item.status === stage.status);
      return {
        status: stage.status,
        label: stage.label,
        count: stageItems.length,
        transitions: STAGE_TRANSITIONS[stage.status],
        items: stageItems,
      };
    }),
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = () => false;
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = () => {};
  }
});

afterEach(() => {
  cleanup();
  delete (globalThis as { __WORKBENCH_ORG__?: unknown }).__WORKBENCH_ORG__;
  window.history.replaceState({}, '', '/');
  vi.restoreAllMocks();
});

describe('CRM LeadsPage frontend', () => {
  it('renders strict five table columns with dynamic authorized productLines and respects readOnly', async () => {
    const lead = makeLead();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata({ productLines: ['photon', 'acoustic'] }));
      if (url.includes(':access')) return jsonResponse(makeAccess({ productLines: ['photon', 'acoustic'], readOnly: true }));
      if (url.includes(':leadList')) {
        const list: LeadListResponse = {
          view: 'personal',
          page: 1,
          pageSize: 50,
          total: 1,
          emptyReason: null,
          items: [lead],
        };
        return jsonResponse(list);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);

    const table = await screen.findByRole('table', { name: '销售线索列表' });
    const headers = within(table).getAllByRole('columnheader').map(th => th.textContent?.trim() ?? '');
    expect(headers.slice(1)).toEqual(['线索与公司', '意向评分', '下次动作', '渠道来源', '当前状态']);
    expect(screen.queryByText(/授权区域：/)).toBeNull();
    expect(screen.getByRole('combobox', { name: '授权产线' }).textContent).toContain('photon');
    expect(screen.getByText(/当前账号为只读权限/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '录入线索' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('runs real-time phone dedupCheck and preserves draft on createLead failure', async () => {
    const dedupCalls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
      if (url.includes(':access')) return jsonResponse(makeAccess());
      if (url.includes(':leadList')) {
        return jsonResponse({
          view: 'personal',
          page: 1,
          pageSize: 50,
          total: 0,
          emptyReason: 'NO_DATA',
          items: [],
        } satisfies LeadListResponse);
      }
      if (url.includes(':dedupCheck')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { phone?: string };
        dedupCalls.push(body.phone ?? '');
        return jsonResponse({
          checked: true,
          duplicate: true,
          complete: true,
          sources: [
            {
              source: 'leads',
              status: 'checked',
              matched: true,
              masked: false,
              reference: { id: '99', leadCode: 'LD-000099', company: '既有客户公司' },
            },
          ],
        });
      }
      if (url.includes(':createLead')) {
        return jsonResponse({ error: { code: 'CONTACT_DATA_FORBIDDEN', message: '文本字段中不能包含手机号' } }, 400);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('暂无线索');

    const companyInput = screen.getByLabelText('公司名称') as HTMLInputElement;
    const phoneInput = screen.getByLabelText('手机号') as HTMLInputElement;
    const testPhone = makePhone(1234);

    fireEvent.change(companyInput, { target: { value: '新锐自动化设备有限公司' } });
    fireEvent.change(phoneInput, { target: { value: testPhone } });

    await waitFor(() => {
      expect(dedupCalls).toContain(testPhone);
    });
    expect(await screen.findByText(/查重预警/)).toBeTruthy();
    expect(screen.getByText(/LD-000099/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '录入线索' }));
    expect(await screen.findByRole('alert')).toBeTruthy();

    // Draft must be preserved intact after submission failure.
    expect(companyInput.value).toBe('新锐自动化设备有限公司');
    expect(phoneInput.value).toBe(testPhone);
  });

  it('switches drawer rows with cache clear, protects against out-of-order responses, guards dirty form with ConfirmDangerDialog, and handles 503/convert/marketConfirm', async () => {
    const lead1 = makeLead({ id: '101', leadCode: 'LD-000101', company: '甲公司', status: 'pending_triage' });
    const lead2 = makeLead({ id: '102', leadCode: 'LD-000102', company: '乙公司', status: 'pending_triage' });

    const detail1Deferred = createDeferred<Response>();
    let lead1RequestCount = 0;
    let marketConfirmCalls = 0;
    const marketConfirmDeferred = createDeferred<Response>();

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
      if (url.includes(':access')) return jsonResponse(makeAccess());
      if (url.includes(':leadList')) {
        return jsonResponse({
          view: 'personal',
          page: 1,
          pageSize: 50,
          total: 2,
          emptyReason: null,
          items: [lead1, lead2],
        } satisfies LeadListResponse);
      }
      if (url.includes(':leadGet') && url.includes('leadId=101')) {
        lead1RequestCount += 1;
        if (lead1RequestCount === 1) {
          return jsonResponse({
            lead: lead1,
            events: [
              { id: 'ev1', kind: 'create', actorId: '10', payload: { company: '甲公司首条时间轴' }, createdAt: '2026-12-20T08:00:00.000Z' },
            ],
          } satisfies LeadDetailResponse);
        }
        return detail1Deferred.promise;
      }
      if (url.includes(':leadGet') && url.includes('leadId=102')) {
        return jsonResponse({
          lead: lead2,
          events: [
            { id: 'ev2', kind: 'create', actorId: '10', payload: { company: '乙公司专属时间轴' }, createdAt: '2026-12-21T08:00:00.000Z' },
          ],
        } satisfies LeadDetailResponse);
      }
      if (url.includes(':registryVerify')) {
        return jsonResponse({ error: { code: 'REGISTRY_NOT_CONFIGURED' } }, 503);
      }
      if (url.includes(':marketConfirm')) {
        marketConfirmCalls += 1;
        return marketConfirmDeferred.promise;
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('甲公司');

    // Open row 1
    fireEvent.click(screen.getByText('甲公司'));
    expect(await screen.findByText(/甲公司首条时间轴/)).toBeTruthy();

    // Downstream convertToDeal disabled honestly
    const convertBtn = screen.getByRole('button', { name: '原地转化为商机' }) as HTMLButtonElement;
    expect(convertBtn.disabled).toBe(true);
    expect(screen.getByText(/下游商机模块尚未就绪/)).toBeTruthy();

    // Registry verify honestly displays 503
    fireEvent.click(screen.getByRole('button', { name: '主体核验' }));
    expect(await screen.findByText(/主体核验服务暂未配置（503）/)).toBeTruthy();

    // Switch to row 2 via next button -> old timeline immediately cleared
    fireEvent.click(screen.getByRole('button', { name: '下一条' }));
    expect(screen.queryByText(/甲公司首条时间轴/)).toBeNull();
    expect(await screen.findByText(/乙公司专属时间轴/)).toBeTruthy();

    // Switch back to row 1 (slow deferred) then immediately press ArrowDown to row 2
    fireEvent.click(screen.getByRole('button', { name: '上一条' }));
    expect(screen.queryByText(/乙公司专属时间轴/)).toBeNull();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(await screen.findByText(/乙公司专属时间轴/)).toBeTruthy();

    // Now resolve the stale row 1 response -> must NOT overwrite row 2!
    detail1Deferred.resolve(
      jsonResponse({
        lead: lead1,
        events: [
          { id: 'ev-stale', kind: 'create', actorId: '10', payload: { company: '陈旧乱序数据' }, createdAt: '2026-12-20T08:00:00.000Z' },
        ],
      } satisfies LeadDetailResponse),
    );
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(screen.queryByText(/陈旧乱序数据/)).toBeNull();
    expect(screen.getByText(/乙公司专属时间轴/)).toBeTruthy();

    // Dirty form guard triggers ConfirmDangerDialog before closing
    const sourceInput = screen.getByLabelText('初审确认来源') as HTMLInputElement;
    fireEvent.change(sourceInput, { target: { value: '客户介绍' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    expect(confirmDialog.getAttribute('data-slot')).toBe('confirm-danger-dialog');
    expect(within(confirmDialog).getByText('放弃未保存的更改？')).toBeTruthy();

    // Cancel keeps drawer open & draft intact
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '继续编辑' }));
    expect((screen.getByLabelText('初审确认来源') as HTMLInputElement).value).toBe('客户介绍');

    // Anti-double-click on marketConfirm
    const confirmBtn = screen.getByRole('button', { name: '初审确认' });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    expect(marketConfirmCalls).toBe(1);
    marketConfirmDeferred.resolve(
      jsonResponse({ replayed: false, lead: { ...lead2, status: 'pending_dispatch', version: 2 } }),
    );
    expect(await screen.findByText(/市场初审已确认/)).toBeTruthy();
  });

  it('isolates four states: 403 forbidden (zero data leak), error retry, empty queue vs filter no-match', async () => {
    // 1) 403 Forbidden
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { code: 'CRM_ACCESS_DENIED' } }, 403)),
    );
    const { unmount } = render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    expect(await screen.findByText(/当前账号暂无访问销售线索的权限/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByLabelText('公司名称')).toBeNull();
    unmount();

    // 2) Filter no-match vs empty queue + error retry
    let failFirst = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':leadList')) {
          if (failFirst) {
            failFirst = false;
            return jsonResponse({ error: { code: 'INTERNAL_ERROR', message: '服务暂不可用' } }, 500);
          }
          if (url.includes('keyword=notfound')) {
            return jsonResponse({
              view: 'personal',
              page: 1,
              pageSize: 50,
              total: 0,
              emptyReason: 'NO_MATCH',
              items: [],
            } satisfies LeadListResponse);
          }
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: 0,
            emptyReason: 'NO_DATA',
            items: [],
          } satisfies LeadListResponse);
        }
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    expect(await screen.findByText('服务暂不可用')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText('暂无线索')).toBeTruthy();

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索线索编号或公司名称' }), { target: { value: 'notfound' } });
    expect(await screen.findByText('当前筛选条件下暂无匹配线索')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重置筛选' })).toBeTruthy();
  });

  it('rolls back kanban card to original column on 409 conflict using within(column)', async () => {
    const lead = makeLead({
      id: '201',
      leadCode: 'LD-000201',
      company: '昆仑光学有限公司',
      status: 'assigned',
      nextFollowAt: null,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':leadList')) {
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: 1,
            emptyReason: null,
            items: [lead],
          } satisfies LeadListResponse);
        }
        if (url.includes(':stageBoard')) return jsonResponse(makeBoard([lead]));
        if (url.includes(':advanceStage')) {
          return jsonResponse({ error: { code: 'VERSION_CONFLICT' } }, 409);
        }
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('昆仑光学有限公司');

    // Switch to stage kanban view
    fireEvent.click(screen.getByRole('radio', { name: '阶段看板' }));

    const assignedCol = await screen.findByRole('region', { name: '线索阶段看板' });
    const assignedSection = assignedCol.querySelector('[data-column-id="assigned"]') as HTMLElement;
    const followingSection = assignedCol.querySelector('[data-column-id="following"]') as HTMLElement;

    expect(within(assignedSection).getByText('昆仑光学有限公司')).toBeTruthy();
    expect(within(assignedSection).getByText('未安排跟进')).toBeTruthy();
    expect(within(followingSection).queryByText('昆仑光学有限公司')).toBeNull();

    // Trigger move to next stage (following) -> 409 conflict rolls back
    fireEvent.click(within(assignedSection).getByRole('button', { name: '移至下一阶段' }));

    expect(await screen.findByText(/该线索已被他人更新，已回滚为最新状态/)).toBeTruthy();
    expect(within(assignedSection).getByText('昆仑光学有限公司')).toBeTruthy();
    expect(within(followingSection).queryByText('昆仑光学有限公司')).toBeNull();
  });

  it('supports insights drilldown (48h overdue & status) and one-click reset', async () => {
    const listUrls: string[] = [];
    const lead = makeLead({ id: '301', leadCode: 'LD-000301', company: '天穹传感', overdue: true });
    const analytics: LeadAnalyticsResponse = {
      view: 'management',
      total: 5,
      overdue: 2,
      byStatus: { pending_triage: 3, following: 2 },
      byGrade: { A: 3, B: 2 },
      bySource: { 官网咨询: 5 },
      overdueRule: { workHours: 48, holidaysConfigured: true },
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':leadList')) {
          listUrls.push(url);
          return jsonResponse({
            view: 'management',
            page: 1,
            pageSize: 50,
            total: 1,
            emptyReason: null,
            items: [lead],
          } satisfies LeadListResponse);
        }
        if (url.includes(':leadAnalytics')) return jsonResponse(analytics);
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('天穹传感');

    fireEvent.click(screen.getByRole('button', { name: '展开洞察' }));
    const panel = await screen.findByRole('region', { name: '管理与市场洞察面板' });

    fireEvent.click(within(panel).getByText('48 工作小时超时'));
    await waitFor(() => {
      expect(listUrls.some(url => url.includes('overdue=true'))).toBe(true);
    });

    fireEvent.click(within(panel).getByRole('button', { name: /待分拣/ }));
    await waitFor(() => {
      expect(listUrls.some(url => url.includes('status=pending_triage'))).toBe(true);
    });

    fireEvent.click(within(panel).getByRole('button', { name: '一键重置' }));
    await waitFor(() => {
      const last = listUrls[listUrls.length - 1];
      expect(last).not.toContain('overdue=true');
      expect(last).not.toContain('status=pending_triage');
    });
  });

  it('requires ConfirmDangerDialog before executing bulk actions', async () => {
    const lead1 = makeLead({ id: '401', leadCode: 'LD-000401', company: '批量测试甲', status: 'assigned' });
    const lead2 = makeLead({ id: '402', leadCode: 'LD-000402', company: '批量测试乙', status: 'assigned' });
    const scoreCalls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess());
        if (url.includes(':leadList')) {
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: 2,
            emptyReason: null,
            items: [lead1, lead2],
          } satisfies LeadListResponse);
        }
        if (url.includes(':scoreLead')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { leadId: string };
          scoreCalls.push(body.leadId);
          return jsonResponse({ replayed: false, lead: body.leadId === '401' ? lead1 : lead2 });
        }
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('批量测试甲');

    fireEvent.click(screen.getByRole('checkbox', { name: '全选本页线索' }));
    const bulkBar = await screen.findByRole('region', { name: '批量操作' });
    fireEvent.click(within(bulkBar).getByRole('button', { name: '批量重新评分' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.getAttribute('data-slot')).toBe('confirm-danger-dialog');
    expect(within(dialog).getByText(/本次批量操作将影响已选中的 2 条线索/)).toBeTruthy();
    expect(scoreCalls).toHaveLength(0);

    fireEvent.click(within(dialog).getByRole('button', { name: /确认执行/ }));
    await waitFor(() => {
      expect(scoreCalls).toEqual(['401', '402']);
    });
  });

  it('fails closed to readOnly when previewUserId is present and access returns 500', async () => {
    window.history.replaceState({}, '', '/crm/leads?previewUserId=42');
    const lead = makeLead({ id: '501', leadCode: 'LD-000501', company: '预览隔离测试公司', status: 'pending_triage' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) {
          return jsonResponse(makeMetadata({ roles: ['crm_sales'], productLines: ['laser'] }));
        }
        if (url.includes(':access')) {
          return jsonResponse({ error: { code: 'INTERNAL_ERROR', message: 'access unavailable' } }, 500);
        }
        if (url.includes(':leadList')) {
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: 1,
            emptyReason: null,
            items: [lead],
          } satisfies LeadListResponse);
        }
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);

    expect(await screen.findByText('预览隔离测试公司')).toBeTruthy();
    expect(screen.getByText(/当前账号为只读权限/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '录入线索' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: '全选本页线索' }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: '选择线索 LD-000501' }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('combobox', { name: '修改 LD-000501 状态' })).toBeNull();
  });

  it('propagates previewUserId on all write API requests so preview sessions cannot mutate as host user', async () => {
    window.history.replaceState({}, '', '/crm/leads?previewUserId=42');
    const calledUrls: string[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        calledUrls.push(String(input));
        return jsonResponse({ error: { code: 'IMPERSONATE_READONLY' } }, 403);
      }),
    );

    const calls = [
      () => checkLeadDedup(makePhone(5001)),
      () => createLead({ eventKey: 'k1', company: '测试公司' }),
      () => asrExtractLead({ eventKey: 'k2', transcript: '语音内容' }),
      () => multimodalCaptureLead({ eventKey: 'k3', parts: [{ seq: 0, type: 'text', text: '摘要' }] }),
      () => scoreLeadAction({ leadId: '1', eventKey: 'k4' }),
      () => marketConfirmLead({ leadId: '1', eventKey: 'k5', version: 1 }),
      () => leaderReassignLead({ leadId: '1', eventKey: 'k6', version: 1, ownerId: '2', reason: '改派' }),
      () => registryVerifyLead({ leadId: '1', eventKey: 'k7' }),
      () => advanceLeadStage({ leadId: '1', eventKey: 'k8', version: 1, toStatus: 'following' }),
      () => convertLeadToDeal({ leadId: '1', eventKey: 'k9', version: 1 }),
    ];

    for (const run of calls) {
      await expect(run()).rejects.toMatchObject({ status: 403, code: 'IMPERSONATE_READONLY' });
    }

    expect(calledUrls).toHaveLength(calls.length);
    for (const url of calledUrls) {
      expect(url).toContain('previewUserId=42');
    }
  });

  it('shows a load error and keeps the blueprint entry when metadata is incomplete', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL) => jsonResponse({ data: { count: 0, items: [] } }));
    vi.stubGlobal('fetch', fetchMock);
    const onOpenBlueprint = vi.fn();

    render(<LeadsPage onOpenBlueprint={onOpenBlueprint} />);

    expect(await screen.findByText('销售线索配置返回不完整，请稍后重试')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重试' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '系统蓝图' }));
    expect(onOpenBlueprint).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes(':leadList'))).toBe(false);
  });

  it('resolves window.__WORKBENCH_ORG__.ownerLineLabels across selects, table, drawer, insights, removes footer scope hint, and keeps 7 create fields structurally uniform', async () => {
    (globalThis as { __WORKBENCH_ORG__?: { ownerLineLabels?: Record<string, string | { zh?: string; en?: string }> } }).__WORKBENCH_ORG__ = {
      ownerLineLabels: {
        line_alpha: '光学传感线',
        line_beta: { zh: '工业视觉线', en: 'Industrial Vision' },
        region_east: '华东区域',
        channel_web: '官网线索',
      },
    };

    expect(resolveScopeLabel('line_alpha')).toBe('光学传感线');
    expect(resolveScopeLabel('line_beta')).toBe('工业视觉线');
    expect(resolveScopeLabel('unknown_code')).toBe('unknown_code');
    expect(resolveScopeLabel('')).toBe('');

    const lead = makeLead({
      id: '601',
      leadCode: 'LD-000601',
      company: '映射测试制造有限公司',
      productLine: 'line_alpha',
      region: 'region_east',
      source: '官网线索',
    });
    const analytics: LeadAnalyticsResponse = {
      view: 'management',
      total: 1,
      overdue: 0,
      byStatus: { pending_triage: 1 },
      byGrade: { A: 1 },
      bySource: { channel_web: 1 },
      overdueRule: { workHours: 48, holidaysConfigured: true },
    };
    const createPayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) {
          return jsonResponse(makeMetadata({ productLines: ['line_alpha', 'line_beta'], region: 'region_east' }));
        }
        if (url.includes(':access')) {
          return jsonResponse(makeAccess({ productLines: ['line_alpha', 'line_beta'] }));
        }
        if (url.includes(':leadList')) {
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: 1,
            emptyReason: null,
            items: [lead],
          } satisfies LeadListResponse);
        }
        if (url.includes(':leadGet')) {
          return jsonResponse({ lead, events: [] } satisfies LeadDetailResponse);
        }
        if (url.includes(':leadAnalytics')) {
          return jsonResponse(analytics);
        }
        if (url.includes(':createLead')) {
          createPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return jsonResponse({
            created: true,
            merged: false,
            reviewRequired: false,
            eventPersisted: true,
            replayed: false,
            masked: false,
            lead,
          });
        }
        return jsonResponse({});
      }),
    );

    const { container } = render(<LeadsPage onOpenBlueprint={vi.fn()} />);

    // 1) Table cell renders mapped Chinese labels instead of raw codes
    const table = await screen.findByRole('table', { name: '销售线索列表' });
    expect(within(table).getByText('光学传感线 · 华东区域')).toBeTruthy();
    expect(within(table).queryByText(/line_alpha/)).toBeNull();
    expect(within(table).queryByText(/region_east/)).toBeNull();

    // 2) Footer no longer shows old engineering scope hint
    expect(screen.queryByText(/授权区域：/)).toBeNull();

    // 3) Create bar productLine select displays mapped Chinese label while submitting raw code
    const createProductLineTrigger = screen.getByRole('combobox', { name: '授权产线' });
    expect(createProductLineTrigger.textContent).toContain('光学传感线');
    expect(createProductLineTrigger.textContent).not.toContain('line_alpha');

    // Verify filter select contains mapped labels when opened
    const filterProductLineTrigger = screen.getByRole('combobox', { name: '产线筛选' });
    fireEvent.keyDown(filterProductLineTrigger, { key: 'ArrowDown' });
    expect(await screen.findByRole('option', { name: '光学传感线' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '工业视觉线' })).toBeTruthy();
    fireEvent.keyDown(filterProductLineTrigger, { key: 'Escape' });

    // Submit create form and assert raw code contract is preserved
    fireEvent.change(screen.getByLabelText('公司名称'), { target: { value: '合同契约验证公司' } });
    fireEvent.click(screen.getByRole('button', { name: '录入线索' }));
    await waitFor(() => {
      expect(createPayloads).toHaveLength(1);
    });
    expect(createPayloads[0].productLine).toBe('line_alpha');
    expect(createPayloads[0].region).toBe('region_east');

    // 4) Detail drawer displays mapped Chinese labels
    fireEvent.click(screen.getByText('映射测试制造有限公司'));
    expect(await screen.findByText('光学传感线 / 华东区域')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    // 5) Insights panel displays mapped Chinese label for source code
    fireEvent.click(screen.getByRole('button', { name: '展开洞察' }));
    const panel = await screen.findByRole('region', { name: '管理与市场洞察面板' });
    expect(await within(panel).findByText('官网线索')).toBeTruthy();
    expect(within(panel).queryByText('channel_web')).toBeNull();

    // 6) All 7 create fields share identical wrapper tag/class and label->control binding
    const grid = container.querySelector('[data-slot="inline-create-grid"]');
    expect(grid).toBeTruthy();
    const fields = Array.from(grid!.children) as HTMLElement[];
    expect(fields).toHaveLength(7);
    for (const field of fields) {
      expect(field.tagName).toBe('DIV');
      expect(field.classList.contains('sw-crm-field')).toBe(true);
      expect(field.getAttribute('data-slot')).toBe('inline-create-field');
      const label = field.querySelector(':scope > label.sw-crm-field-label') as HTMLLabelElement | null;
      expect(label).toBeTruthy();
      expect(label!.htmlFor).toBeTruthy();
      const control = document.getElementById(label!.htmlFor);
      expect(control).toBeTruthy();
      expect(field.contains(control)).toBe(true);
    }
  });

  it('keeps Chinese no-permission notice when authorizedProductLines is empty', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata({ productLines: [] }));
        if (url.includes(':access')) return jsonResponse(makeAccess({ productLines: [], readOnly: false }));
        if (url.includes(':leadList')) {
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: 0,
            emptyReason: 'NO_DATA',
            items: [],
          } satisfies LeadListResponse);
        }
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);

    expect(await screen.findByText('当前账号尚未分配可用产线，暂无法录入新线索。')).toBeTruthy();
    expect(screen.queryByText(/授权区域：/)).toBeNull();
    expect((screen.getByRole('button', { name: '录入线索' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
