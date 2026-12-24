// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { LEAD_GRADES, LEAD_STAGES, STAGE_TRANSITIONS } from '../src/shared/lead-domain';
import { InlineLeadCreateBar } from '../src/client/components/InlineLeadCreateBar';
import { channelCatalog } from '../src/shared/lead-channels';
import { mediaLimits } from '../src/shared/lead-media';
import { LeadsPage } from '../src/client/LeadsPage';
import {
  channelOptions,
  formatProductLineLabel,
  formatTwoLevelChannel,
  matchesDateRange,
  resolveScopeLabel,
} from '../src/client/lead-helpers';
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
  revealContact,
  scoreLeadAction,
  suggestLead,
  updateLead,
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
    productLine: 'line_alpha',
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
    createdAt: '2026-12-22T08:00:00.000Z',
    updatedAt: '2026-12-22T08:00:00.000Z',
    requirementSummary: '新建产线需要在线精密检测设备',
    recommendedSolution: '标准产品方案，搭配现场安装培训',
    firstCallAdvice: '确认检测节拍、数量与预算周期',
    overdue: false,
    reviewCount: 0,
    ...overrides,
  };
}

function makeMetadata(overrides: Partial<LeadMetadata> = {}): LeadMetadata {
  return {
    productLines: ['line_alpha', 'line_beta'],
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
    productLines: ['line_alpha', 'line_beta'],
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

describe('CRM LeadsPage frontend (1D enhanced)', () => {
  it('renders clean default state without permanent create card, expands 4-field form on "+ 新建线索", and enforces 5 all-Chinese columns', async () => {
    (globalThis as { __WORKBENCH_ORG__?: { ownerLineLabels?: Record<string, string | { zh?: string; en?: string }> } }).__WORKBENCH_ORG__ = {
      ownerLineLabels: {
        line_alpha: '光学传感线',
        line_beta: { zh: '工业视觉线', en: 'Industrial Vision' },
      },
    };

    const lead = makeLead({
      productLine: 'line_alpha',
      source: '官网咨询',
      proxyPurchase: true,
      terminalCompany: '终端电子厂',
    });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
      if (url.includes(':access')) return jsonResponse(makeAccess({ readOnly: true }));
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
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);

    const table = await screen.findByRole('table', { name: '销售线索列表' });
    const headers = within(table).getAllByRole('columnheader').map(th => th.textContent?.trim() ?? '');
    expect(headers.slice(1)).toEqual([
      '客户与联系人',
      'AI 意向',
      '需求与 AI 建议',
      '渠道与产线',
      '状态与负责人',
    ]);

    // Default state has NO permanent inline create card
    expect(screen.queryByRole('region', { name: '快速新建线索' })).toBeNull();
    // Chinese labels resolved, zero raw English underscore codes in table
    expect(within(table).getByText('光学传感线')).toBeTruthy();
    expect(within(table).getByText('线上获客 / 官网咨询')).toBeTruthy();
    const scoreText = within(table).getByText('A 级 · 80 分');
    expect(scoreText.className).toContain('sw-crm-lead-intent-score');
    expect(scoreText.className).toContain('sw-crm-nowrap');
    expect(scoreText.closest('td')?.className).toContain('sw-crm-lead-intent-col');
    expect(within(table).queryByText(/line_alpha/)).toBeNull();
    expect(screen.getByText(/当前账号为只读权限/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '+ 新建线索' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('expands 2-row 4-field create bar, runs dedupCheck + suggestLead preview, collapses more options by default, and preserves draft on failure', async () => {
    (globalThis as { __WORKBENCH_ORG__?: { ownerLineLabels?: Record<string, string> } }).__WORKBENCH_ORG__ = {
      ownerLineLabels: {
        line_alpha: '光学传感线',
        line_beta: '工业视觉线',
      },
    };

    const dedupCalls: string[] = [];
    const suggestPayloads: Array<Record<string, unknown>> = [];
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
      if (url.includes(':suggestLead')) {
        suggestPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return jsonResponse({
          productLine: 'line_alpha',
          source: '客户介绍',
          intent: 'high',
          score: 88,
          grade: 'S',
          factors: [],
          nextFollowAt: '2026-12-25T08:00:00.000Z',
          requirementSummary: '朋友介绍采购在线检测设备，尽快报价',
          recommendedSolution: '标准视觉检测方案配安装培训',
          firstCallAdvice: '确认检测精度、数量与交期',
          fallbackUsed: false,
        });
      }
      if (url.includes(':createLead')) {
        return jsonResponse({ error: { code: 'CONTACT_DATA_FORBIDDEN', message: '文本字段中不能包含手机号' } }, 400);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('暂无线索');

    // Click "+ 新建线索" to expand 4-field form
    fireEvent.click(screen.getByRole('button', { name: '+ 新建线索' }));
    const createRegion = await screen.findByRole('region', { name: '快速新建线索' });
    expect(within(createRegion).getByLabelText('公司名称')).toBeTruthy();
    expect(within(createRegion).getByLabelText('联系人姓名')).toBeTruthy();
    expect(within(createRegion).getByLabelText('手机号')).toBeTruthy();
    expect(within(createRegion).getByLabelText('客户需求与应用场景')).toBeTruthy();

    // More options collapsed by default
    expect(container.querySelector('[data-slot="inline-create-more"]')).toBeNull();
    fireEvent.click(within(createRegion).getByRole('button', { name: '更多选项（手动覆盖）' }));
    expect(container.querySelector('[data-slot="inline-create-more"]')).toBeTruthy();

    const companyInput = within(createRegion).getByLabelText('公司名称') as HTMLInputElement;
    const phoneInput = within(createRegion).getByLabelText('手机号') as HTMLInputElement;
    const reqInput = within(createRegion).getByLabelText('客户需求与应用场景') as HTMLInputElement;
    const testPhone = makePhone(1234);

    fireEvent.change(companyInput, { target: { value: '新锐自动化设备有限公司' } });
    fireEvent.change(phoneInput, { target: { value: testPhone } });
    fireEvent.change(reqInput, { target: { value: '朋友介绍采购在线检测设备，尽快报价' } });

    await waitFor(() => {
      expect(dedupCalls).toContain(testPhone);
      expect(suggestPayloads.length).toBeGreaterThan(0);
    });

    expect(await screen.findByText(/查重预警/)).toBeTruthy();
    expect(screen.getByText(/LD-000099/)).toBeTruthy();

    // Verify AI suggest preview displays Chinese line, two-level channel, grade, solution & advice
    await screen.findByText(/AI 自动推导/);
    const previewStrip = container.querySelector('[data-slot="ai-suggest-preview"]') as HTMLElement;
    expect(previewStrip).toBeTruthy();
    expect(within(previewStrip).getByText(/光学传感线/)).toBeTruthy();
    expect(within(previewStrip).getByText(/老客转介 \/ 客户介绍/)).toBeTruthy();
    expect(within(previewStrip).getByText(/标准视觉检测方案配安装培训/)).toBeTruthy();
    expect(within(previewStrip).getByText(/确认检测精度、数量与交期/)).toBeTruthy();

    // Submit fails -> draft preserved intact
    fireEvent.click(within(createRegion).getByRole('button', { name: '录入线索' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(companyInput.value).toBe('新锐自动化设备有限公司');
    expect(phoneInput.value).toBe(testPhone);

    // Close button collapses the bar
    fireEvent.click(within(createRegion).getByRole('button', { name: '关闭新建线索' }));
    expect(screen.queryByRole('region', { name: '快速新建线索' })).toBeNull();
  });

  it('handles voice dual-mode mic fallback and multimodal screenshot paste', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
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
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('暂无线索');

    fireEvent.click(screen.getByRole('button', { name: '+ 新建线索' }));

    // 1) Voice dual-mode: MediaRecorder unavailable -> graceful fallback notice
    fireEvent.click(screen.getByRole('button', { name: '语音预填' }));
    fireEvent.click(screen.getByRole('button', { name: '开口录音' }));
    expect(await screen.findByText(/已自动降级为拖放或选择音视频文件模式/)).toBeTruthy();

    // Select an audio file in fallback mode
    const audioInput = screen.getByLabelText('选择音视频文件') as HTMLInputElement;
    const audioFile = new File(['audio-bytes'], 'call_record.m4a', { type: 'audio/mp4' });
    fireEvent.change(audioInput, { target: { files: [audioFile] } });
    expect(await screen.findByText(/已加载音频：call_record\.m4a/)).toBeTruthy();

    // 2) Multimodal mode: Ctrl+V screenshot paste adds image chip
    fireEvent.click(screen.getByRole('button', { name: '图文预填' }));
    const dropzone = screen.getByLabelText('图文名片上传与粘贴区');
    const cardFile = new File(['png-bytes'], 'card_shot.png', { type: 'image/png' });
    fireEvent.paste(dropzone, {
      clipboardData: {
        items: [{ type: 'image/png', getAsFile: () => cardFile }],
        files: [cardFile],
      },
    });
    expect(await screen.findByText('card_shot.png')).toBeTruthy();
  });

  it('supports date range filtering (today/7d/30d/quarter/custom) and syncs URL query without breaking /crm/leads pathname or previewUserId', async () => {
    window.history.replaceState({}, '', '/crm/leads?previewUserId=77&dateRange=7d');

    const now = new Date();
    const recentIso = new Date(now.getTime() - 2 * 86_400_000).toISOString();
    const oldIso = new Date(now.getTime() - 45 * 86_400_000).toISOString();

    const recentLead = makeLead({ id: '701', leadCode: 'LD-000701', company: '近期新建客户', createdAt: recentIso });
    const oldLead = makeLead({ id: '702', leadCode: 'LD-000702', company: '历史归档客户', createdAt: oldIso });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(':leadMetadata')) return jsonResponse(makeMetadata());
        if (url.includes(':access')) return jsonResponse(makeAccess({ readOnly: false }));
        if (url.includes(':leadList')) {
          return jsonResponse({
            view: 'personal',
            page: 1,
            pageSize: 50,
            total: 2,
            emptyReason: null,
            items: [recentLead, oldLead],
          } satisfies LeadListResponse);
        }
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);

    // Initial URL ?dateRange=7d filters out the 45-day-old lead
    expect(await screen.findByText('近期新建客户')).toBeTruthy();
    expect(screen.queryByText('历史归档客户')).toBeNull();

    // Update search filter -> URL query preserves pathname /crm/leads and previewUserId=77
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索线索编号或公司名称' }), {
      target: { value: '近期' },
    });

    await waitFor(() => {
      expect(window.location.pathname).toBe('/crm/leads');
      expect(window.location.search).toContain('previewUserId=77');
      expect(window.location.search).toContain('dateRange=7d');
      expect(window.location.search).toContain('keyword=');
    });

    // Helper unit checks for custom & quarter presets
    expect(matchesDateRange('2026-12-10T10:00:00.000Z', 'custom', '2026-12-01', '2026-12-15')).toBe(true);
    expect(matchesDateRange('2026-11-20T10:00:00.000Z', 'custom', '2026-12-01', '2026-12-15')).toBe(false);
    expect(formatTwoLevelChannel('电话录音')).toBe('待确认渠道 / 主动开发');
    expect(formatProductLineLabel('raw_unknown_line')).toBe('默认产线');
  });

  it('renders 720px 4-block drawer with audited revealContact, first-call dirty guard, cache clear, out-of-order protection, and 503/convert/marketConfirm', async () => {
    const plainPhone = makePhone(8899);
    const lead1 = makeLead({
      id: '101',
      leadCode: 'LD-000101',
      company: '甲公司',
      status: 'pending_triage',
      contactId: '9001',
      phone: '139****8899',
      audioUrl: 'https://example.com/demo.mp3',
    });
    const lead2 = makeLead({
      id: '102',
      leadCode: 'LD-000102',
      company: '乙公司',
      status: 'pending_triage',
    });

    const detail1Deferred = createDeferred<Response>();
    let lead1RequestCount = 0;
    let marketConfirmCalls = 0;
    let revealCalls = 0;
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
      if (url.includes(':revealContact')) {
        revealCalls += 1;
        return jsonResponse({
          contactId: '9001',
          phone: plainPhone,
          email: 'contact@example.com',
          imHandle: 'wx_demo',
        });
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

    // Verify 4 blocks exist inside the 720px drawer
    const drawer = screen.getByRole('dialog');
    expect(drawer.className).toContain('sw-crm-lead-drawer');
    expect(within(drawer).getByRole('region', { name: '头部身份' })).toBeTruthy();
    expect(within(drawer).getByRole('region', { name: '联系人信息' })).toBeTruthy();
    expect(within(drawer).getByRole('region', { name: '客户原始需求' })).toBeTruthy();
    expect(within(drawer).getByRole('region', { name: 'AI 推荐方案与首通建议' })).toBeTruthy();
    expect(within(drawer).getByRole('region', { name: '记录首通纪要' })).toBeTruthy();
    expect(within(drawer).getByLabelText('原始通话录音试听')).toBeTruthy();

    // Reveal contact calls audited revealContact API
    fireEvent.click(within(drawer).getByRole('button', { name: '查看明文' }));
    await waitFor(() => {
      expect(revealCalls).toBe(1);
    });
    expect(await within(drawer).findByText(plainPhone)).toBeTruthy();

    // Downstream convertToDeal disabled honestly
    const convertBtn = within(drawer).getByRole('button', { name: '一键转商机' }) as HTMLButtonElement;
    expect(convertBtn.disabled).toBe(true);
    expect(within(drawer).getByText(/下游商机模块尚未就绪/)).toBeTruthy();

    // Registry verify honestly displays 503
    fireEvent.click(within(drawer).getByRole('button', { name: '主体核验' }));
    expect(await screen.findByText(/主体核验服务暂未配置（503）/)).toBeTruthy();

    // Switch to row 2 via ArrowDown -> old timeline immediately cleared
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.queryByText(/甲公司首条时间轴/)).toBeNull();
    expect(await screen.findByText(/乙公司专属时间轴/)).toBeTruthy();

    // Switch back to row 1 (slow deferred) then immediately press ArrowDown to row 2
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(screen.queryByText(/乙公司专属时间轴/)).toBeNull();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(await screen.findByText(/乙公司专属时间轴/)).toBeTruthy();

    // Stale row 1 response must NOT overwrite row 2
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

    // Dirty first-call note triggers ConfirmDangerDialog before closing
    const noteArea = screen.getByLabelText('首通纪要内容') as HTMLTextAreaElement;
    fireEvent.change(noteArea, { target: { value: '客户计划下周看样机' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    expect(confirmDialog.getAttribute('data-slot')).toBe('confirm-danger-dialog');
    expect(within(confirmDialog).getByText('放弃未保存的更改？')).toBeTruthy();

    // Cancel keeps drawer open & draft intact
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '继续编辑' }));
    expect((screen.getByLabelText('首通纪要内容') as HTMLTextAreaElement).value).toBe('客户计划下周看样机');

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
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: { code: 'CRM_ACCESS_DENIED' } }, 403)),
    );
    const { unmount } = render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    expect(await screen.findByText(/当前账号暂无访问销售线索的权限/)).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByLabelText('公司名称')).toBeNull();
    unmount();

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

    fireEvent.click(screen.getByRole('radio', { name: '阶段看板' }));

    const assignedCol = await screen.findByRole('region', { name: '线索阶段看板' });
    const assignedSection = assignedCol.querySelector('[data-column-id="assigned"]') as HTMLElement;
    const followingSection = assignedCol.querySelector('[data-column-id="following"]') as HTMLElement;

    expect(within(assignedSection).getByText('昆仑光学有限公司')).toBeTruthy();
    expect(within(assignedSection).getByText('未安排跟进')).toBeTruthy();
    expect(within(followingSection).queryByText('昆仑光学有限公司')).toBeNull();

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
          return jsonResponse(makeMetadata({ roles: ['crm_sales'], productLines: ['line_alpha'] }));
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
    expect((screen.getByRole('button', { name: '+ 新建线索' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: '全选本页线索' }) as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('checkbox', { name: '选择线索 LD-000501' }) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByRole('combobox', { name: '修改 LD-000501 状态' })).toBeNull();
  });

  it('propagates previewUserId on all write API requests including suggestLead, updateLead, and revealContact', async () => {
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
      () => suggestLead({ requirementSummary: '采购精密设备' }),
      () => createLead({ eventKey: 'k1', company: '测试公司' }),
      () => updateLead({ leadId: '1', eventKey: 'k10', version: 1, requirementSummary: '首通纪要' }),
      () => revealContact('9001'),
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

  it('resolves window.__WORKBENCH_ORG__.ownerLineLabels across selects, table, drawer, insights and keeps Chinese no-permission notice', async () => {
    (globalThis as { __WORKBENCH_ORG__?: { ownerLineLabels?: Record<string, string | { zh?: string; en?: string }> } }).__WORKBENCH_ORG__ = {
      ownerLineLabels: {
        line_alpha: '光学传感线',
        line_beta: { zh: '工业视觉线', en: 'Industrial Vision' },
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
      source: '官网咨询',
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
        if (url.includes(':leadGet')) {
          return jsonResponse({ lead, events: [] } satisfies LeadDetailResponse);
        }
        if (url.includes(':leadAnalytics')) return jsonResponse(analytics);
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);

    const table = await screen.findByRole('table', { name: '销售线索列表' });
    expect(within(table).getByText('光学传感线')).toBeTruthy();
    expect(within(table).queryByText(/line_alpha/)).toBeNull();

    // Filter select contains mapped labels
    const filterProductLineTrigger = screen.getByRole('combobox', { name: '产线筛选' });
    fireEvent.keyDown(filterProductLineTrigger, { key: 'ArrowDown' });
    expect(await screen.findByRole('option', { name: '光学传感线' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '工业视觉线' })).toBeTruthy();
    fireEvent.keyDown(filterProductLineTrigger, { key: 'Escape' });

    // Insights panel displays mapped Chinese label for source code
    fireEvent.click(screen.getByRole('button', { name: '展开洞察' }));
    const panel = await screen.findByRole('region', { name: '管理与市场洞察面板' });
    expect(await within(panel).findByText('官网线索')).toBeTruthy();
    expect(within(panel).queryByText('channel_web')).toBeNull();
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
    expect((screen.getByRole('button', { name: '+ 新建线索' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('discards stale revealContact and fallback leadGet responses after switching leads without cross-lead contamination', async () => {
    const leadAPhone = makePhone(1111);
    const leadBPhone = makePhone(2222);
    const leadCPhone = makePhone(3333);

    const leadA = makeLead({
      id: '801',
      leadCode: 'LD-000801',
      company: '线索甲企业',
      contactId: '9801',
      contactName: '甲联系人',
      phone: '139****1111',
      wechat: 'wx_mask_a',
      email: 'mask_a@example.com',
    });
    const leadB = makeLead({
      id: '802',
      leadCode: 'LD-000802',
      company: '线索乙企业',
      contactId: '9802',
      contactName: '乙联系人',
      phone: '139****2222',
      wechat: 'wx_mask_b',
      email: 'mask_b@example.com',
    });
    const leadC = makeLead({
      id: '803',
      leadCode: 'LD-000803',
      company: '线索丙企业',
      contactId: undefined,
      contactName: '丙联系人',
      phone: '139****3333',
      wechat: 'wx_mask_c',
      email: 'mask_c@example.com',
    });

    const revealADeferred = createDeferred<Response>();
    const revealBDeferred = createDeferred<Response>();
    const revealCLateDetail = createDeferred<Response>();
    let leadCGetCount = 0;

    const writeTextMock = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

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
            total: 3,
            emptyReason: null,
            items: [leadA, leadB, leadC],
          } satisfies LeadListResponse);
        }
        if (url.includes(':leadGet') && url.includes('leadId=801')) {
          return jsonResponse({ lead: leadA, events: [] } satisfies LeadDetailResponse);
        }
        if (url.includes(':leadGet') && url.includes('leadId=802')) {
          return jsonResponse({ lead: leadB, events: [] } satisfies LeadDetailResponse);
        }
        if (url.includes(':leadGet') && url.includes('leadId=803')) {
          leadCGetCount += 1;
          if (leadCGetCount === 1) {
            return jsonResponse({ lead: leadC, events: [] } satisfies LeadDetailResponse);
          }
          return revealCLateDetail.promise;
        }
        if (url.includes(':revealContact')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { contactId?: string };
          if (body.contactId === '9801') return revealADeferred.promise;
          if (body.contactId === '9802') return revealBDeferred.promise;
        }
        return jsonResponse({});
      }),
    );

    render(<LeadsPage onOpenBlueprint={vi.fn()} />);
    await screen.findByText('线索甲企业');

    // 1) Open Lead A and click "查看明文" (in-flight)
    fireEvent.click(screen.getByText('线索甲企业'));
    const drawer = await screen.findByRole('dialog');
    await within(drawer).findByText('甲联系人');
    fireEvent.click(within(drawer).getByRole('button', { name: '查看明文' }));
    expect(within(drawer).getByRole('button', { name: '读取中…' })).toBeTruthy();

    // 2) Switch to Lead B before Lead A's reveal resolves -> revealBusy resets immediately
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await within(drawer).findByText('乙联系人');
    const revealBtnOnB = within(drawer).getByRole('button', { name: '查看明文' }) as HTMLButtonElement;
    expect(revealBtnOnB.disabled).toBe(false);

    // 3) Lead A's reveal resolves late -> must be discarded; Lead B must keep its own masked phone & copy
    revealADeferred.resolve(
      jsonResponse({
        contactId: '9801',
        phone: leadAPhone,
        email: 'plain_a@example.com',
        imHandle: 'wx_plain_a',
      }),
    );
    await new Promise(resolve => setTimeout(resolve, 20));

    const contactCard = within(drawer).getByRole('region', { name: '联系人信息' });
    expect(within(contactCard).queryByText(leadAPhone)).toBeNull();
    expect(within(contactCard).queryByText('plain_a@example.com')).toBeNull();
    expect(within(contactCard).queryByText('wx_plain_a')).toBeNull();
    expect(within(contactCard).getByText('139****2222')).toBeTruthy();

    fireEvent.click(within(contactCard).getByRole('button', { name: '一键复制' }));
    await waitFor(() => {
      expect(writeTextMock).toHaveBeenCalledTimes(1);
    });
    const copied = String(writeTextMock.mock.calls[0][0]);
    expect(copied).toContain('乙联系人');
    expect(copied).toContain('139****2222');
    expect(copied).not.toContain(leadAPhone);

    // 4) Switch to Lead C (no contactId), trigger fallback reveal, then switch back to Lead B and start Lead B reveal
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    await within(drawer).findByText('丙联系人');
    fireEvent.click(within(drawer).getByRole('button', { name: '查看明文' }));

    fireEvent.keyDown(window, { key: 'ArrowUp' });
    await within(drawer).findByText('乙联系人');
    fireEvent.click(within(drawer).getByRole('button', { name: '查看明文' }));
    expect(within(drawer).getByRole('button', { name: '读取中…' })).toBeTruthy();

    // Stale Lead C fallback response arrives late -> must NOT overwrite Lead B detail or clear Lead B's revealBusy
    revealCLateDetail.resolve(
      jsonResponse({
        lead: { ...leadC, phone: leadCPhone, email: 'plain_c@example.com', wechat: 'wx_plain_c' },
        events: [],
      } satisfies LeadDetailResponse),
    );
    await new Promise(resolve => setTimeout(resolve, 20));

    expect(within(drawer).getByText('乙联系人')).toBeTruthy();
    expect(within(drawer).queryByText('丙联系人')).toBeNull();
    expect(within(drawer).queryByText(leadCPhone)).toBeNull();
    expect(within(drawer).getByRole('button', { name: '读取中…' })).toBeTruthy();

    // Lead B's own reveal completes normally
    revealBDeferred.resolve(
      jsonResponse({
        contactId: '9802',
        phone: leadBPhone,
        email: 'plain_b@example.com',
        imHandle: 'wx_plain_b',
      }),
    );
    expect(await within(drawer).findByText(leadBPhone)).toBeTruthy();
  });
});

describe('light lead drawer', () => {
  type Handler = (body: Record<string, unknown>) => Response;
  // Opens the drawer for one lead. Each write action is answered by its own handler.
  async function openDrawer(lead: LeadRecord, options: {
    events?: LeadDetailResponse['events']; handlers?: Record<string, Handler>; onOpenAccount?: (path: string) => void;
    metadata?: Partial<LeadMetadata>;
  } = {}) {
    const state = { lead };
    const requested: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const action = url.split(':').pop()!.split('?')[0];
      requested.push(url);
      if (action === 'leadMetadata') return jsonResponse(makeMetadata(options.metadata));
      if (action === 'access') return jsonResponse(makeAccess());
      if (action === 'leadList') {
        return jsonResponse({ view: 'personal', page: 1, pageSize: 50, total: 1, emptyReason: null, items: [lead] });
      }
      if (action === 'leadGet') return jsonResponse({ lead: state.lead, events: options.events ?? [] });
      const handler = options.handlers?.[action];
      return handler ? handler(JSON.parse(String(init?.body ?? '{}'))) : jsonResponse({});
    }));
    render(<LeadsPage onOpenBlueprint={vi.fn()} onOpenAccount={options.onOpenAccount} />);
    fireEvent.click(await screen.findByText(lead.company));
    const drawer = await screen.findByRole('dialog');
    await within(drawer).findByRole('region', { name: '头部身份' });
    return { drawer, state, requested };
  }

  async function choose(label: string, option: string) {
    const trigger = screen.getByRole('combobox', { name: label });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('option', { name: option }));
  }

  it('folds the score and the entry method and leaves out empty contact fields', async () => {
    const { drawer } = await openDrawer(makeLead({ grade: 'A', score: 70, matchedAccount: null }));
    const badge = within(drawer).getByRole('button', { name: 'A 级 · 70 分' });
    expect(badge.getAttribute('aria-expanded')).toBe('false');
    expect(within(drawer).queryByText(/意向明确/)).toBeNull();
    fireEvent.click(badge);
    expect(within(drawer).getByText(/意向明确/)).toBeTruthy();
    fireEvent.click(badge);
    expect(within(drawer).queryByText(/意向明确/)).toBeNull();

    const card = within(drawer).getByRole('region', { name: '联系人信息' });
    for (const label of ['职位', '微信', '邮箱', '未填写']) expect(within(card).queryByText(label)).toBeNull();
    expect(within(card).getByText('林工')).toBeTruthy();
    expect(within(drawer).getByText('新客')).toBeTruthy();
    expect(within(drawer).getByText('待指定')).toBeTruthy();
    expect(drawer.textContent).not.toMatch(/销售 #|成员 #/);

    expect(within(drawer).queryByText('录入方式')).toBeNull();
    expect(drawer.querySelector('[data-slot="lead-attachments"]')).toBeNull();
    fireEvent.click(within(drawer).getByRole('button', { name: '展开录入信息' }));
    expect(within(drawer).getByText('录入方式')).toBeTruthy();
  });

  it('marks original recordings and opens the known customer after unsaved notes are settled', async () => {
    const onOpenAccount = vi.fn();
    const { drawer } = await openDrawer(makeLead({
      ownerName: '示例销售', matchedAccount: { id: 77, name: '示例客户', groupRootName: '示例集团', accountTier: 'A' },
    }), {
      onOpenAccount,
      events: [{ id: 'e1', kind: 'asr_extract', actorId: '10', actorName: '示例销售', payload: {}, createdAt: '2026-12-20T08:00:00.000Z' }],
    });
    expect(within(drawer).getByText(/语音附件/)).toBeTruthy();
    expect(within(drawer).queryByText('新客')).toBeNull();
    const link = within(drawer).getByRole('link', { name: '老客 · 查看公司全景 →' });
    expect(link.getAttribute('href')).toBe('/crm/accounts/77');
    fireEvent.change(screen.getByLabelText('首通纪要内容'), { target: { value: '草稿' } });
    fireEvent.click(link);
    expect(onOpenAccount).not.toHaveBeenCalled();
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: '放弃并打开' }));
    expect(onOpenAccount).toHaveBeenCalledWith('/crm/accounts/77');
  });

  it('shows the customer entry by itself after the conversion', async () => {
    const lead = makeLead({ status: 'following', matchedAccount: null });
    const converted = { ...lead, status: 'converted' as const, accountId: '78', dealId: 'DEAL-1', version: 2 };
    const { drawer, state } = await openDrawer(lead, {
      metadata: { capabilities: { registryVerify: false, convertToDeal: true, dedupSources: ['leads'] } },
      handlers: {
        convertToDeal: () => {
          state.lead = { ...converted, matchedAccount: { id: 78, name: lead.company } };
          return jsonResponse({ replayed: false, dealId: 'DEAL-1', lead: { ...converted, matchedAccount: undefined } });
        },
      },
    });
    expect(within(drawer).getByText('新客')).toBeTruthy();
    fireEvent.click(within(drawer).getByRole('button', { name: '一键转商机' }));
    expect(await within(drawer).findByRole('link', { name: '老客 · 查看公司全景 →' })).toBeTruthy();
    expect(within(drawer).queryByText('新客')).toBeNull();
  });

  it('adds contact details from one light action and sends only what was typed', async () => {
    const lead = makeLead({ matchedAccount: null });
    const update = vi.fn((body: Record<string, unknown>) => {
      state.lead = { ...lead, contactTitle: '采购经理', wechat: 'demo_handle', version: 2 };
      return jsonResponse({ replayed: false, lead: body && state.lead });
    });
    const { drawer, state } = await openDrawer(lead, { handlers: { updateLead: update } });
    fireEvent.click(within(drawer).getByRole('button', { name: '+ 补充联系方式' }));
    expect(within(drawer).queryByLabelText('补充手机')).toBeNull();
    fireEvent.change(within(drawer).getByLabelText('补充职位'), { target: { value: '采购经理' } });
    fireEvent.change(within(drawer).getByLabelText('补充微信'), { target: { value: 'demo_handle' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '保存联系方式' }));
    expect(await within(drawer).findByText('采购经理')).toBeTruthy();
    expect(within(drawer).getByText('d***')).toBeTruthy();
    const { eventKey, ...sent } = update.mock.calls[0][0];
    expect(eventKey).toBeTruthy();
    expect(sent).toEqual({ leadId: lead.id, version: 1, contactTitle: '采购经理', wechat: 'demo_handle' });
  });

  it('asks for a leader by name in place, without an alarm', async () => {
    const lead = makeLead({ matchedAccount: null });
    const confirm = vi.fn((body: Record<string, unknown>) => body.leaderId
      ? jsonResponse({ replayed: false, lead: { ...lead, status: 'pending_dispatch', version: 2 } })
      : jsonResponse({ error: { code: 'LEADER_NOT_FOUND' } }, 409));
    const { drawer, requested } = await openDrawer(lead, {
      handlers: { marketConfirm: confirm, leadAssignees: () => jsonResponse({ items: [{ id: '20', name: '示例组长' }] }) },
    });
    expect(requested.some(url => url.includes(':leadAssignees'))).toBe(false);
    fireEvent.click(within(drawer).getByRole('button', { name: '初审确认' }));
    expect(await within(drawer).findByText('暂无自动匹配的团队负责人，请选择后再确认。')).toBeTruthy();
    expect(within(drawer).queryByRole('alert')).toBeNull();
    expect(drawer.querySelector('select')).toBeNull();
    await waitFor(() => expect(screen.getByRole('combobox', { name: '选择团队负责人' }).textContent).toContain('按默认规则'));
    await choose('选择团队负责人', '示例组长');
    fireEvent.click(within(drawer).getByRole('button', { name: '初审确认' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(confirm.mock.calls[1][0]).toMatchObject({ leaderId: '20' });
  });

  it('reassigns by name', async () => {
    const lead = makeLead({ status: 'assigned', ownerName: '示例销售', matchedAccount: null });
    const reassign = vi.fn((_body: Record<string, unknown>) =>
      jsonResponse({ replayed: false, lead: { ...lead, ownerId: '11', ownerName: '示例同事', version: 2 } }));
    const { drawer } = await openDrawer(lead, {
      handlers: { leaderReassign: reassign, leadAssignees: () => jsonResponse({ items: [{ id: '11', name: '示例同事' }] }) },
    });
    fireEvent.click(within(drawer).getByRole('button', { name: '改派' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '选择新负责人' }).textContent).toContain('请选择'));
    await choose('选择新负责人', '示例同事');
    fireEvent.change(within(drawer).getByLabelText('改派原因'), { target: { value: '调整分工' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '确认改派' }));
    expect(await within(drawer).findByText('已改派至示例同事。')).toBeTruthy();
    expect(reassign.mock.calls[0][0]).toMatchObject({ ownerId: '11', reason: '调整分工' });
  });

  it('keeps acquisition channel clean in view mode, expands editor on "修改渠道", and collapses after cancel or save', async () => {
    const lead = makeLead({ source: '官网咨询', matchedAccount: null });
    const update = vi.fn((body: Record<string, unknown>) => {
      state.lead = { ...lead, source: String(body.source ?? lead.source), version: 2 };
      return jsonResponse({ replayed: false, lead: state.lead });
    });
    const { drawer, state } = await openDrawer(lead, { handlers: { updateLead: update } });

    // Default view mode: shows channel name + "修改渠道" button, no select or save button
    expect(within(drawer).getByText('线上获客 / 官网咨询')).toBeTruthy();
    expect(within(drawer).getByRole('button', { name: '修改渠道' })).toBeTruthy();
    expect(within(drawer).queryByRole('combobox', { name: '修改获知渠道' })).toBeNull();
    expect(within(drawer).queryByRole('button', { name: '保存渠道' })).toBeNull();

    // Expand and cancel -> collapses back to clean view mode
    fireEvent.click(within(drawer).getByRole('button', { name: '修改渠道' }));
    expect(within(drawer).getByRole('combobox', { name: '修改获知渠道' })).toBeTruthy();
    expect((within(drawer).getByRole('button', { name: '保存渠道' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(drawer).getByRole('button', { name: '取消' }));
    expect(within(drawer).queryByRole('combobox', { name: '修改获知渠道' })).toBeNull();
    expect(within(drawer).queryByRole('button', { name: '保存渠道' })).toBeNull();
    expect(within(drawer).getByRole('button', { name: '修改渠道' })).toBeTruthy();

    // Expand, select a new channel, save -> calls updateLead and auto-collapses to view mode
    fireEvent.click(within(drawer).getByRole('button', { name: '修改渠道' }));
    await choose('修改获知渠道', '客户推荐 / 客户介绍');
    fireEvent.click(within(drawer).getByRole('button', { name: '保存渠道' }));
    expect(await within(drawer).findByText('获知渠道已保存。')).toBeTruthy();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toMatchObject({ leadId: lead.id, version: 1, source: 'referral_general' });
    expect(within(drawer).getByText('客户推荐 / 客户介绍')).toBeTruthy();
    expect(within(drawer).queryByRole('combobox', { name: '修改获知渠道' })).toBeNull();
    expect(within(drawer).queryByRole('button', { name: '保存渠道' })).toBeNull();
    expect(within(drawer).getByRole('button', { name: '修改渠道' })).toBeTruthy();
  });
});

describe('configured acquisition and media drafts', () => {
  const item = { code: 'expo_desk', label: '展台咨询', enabled: true, sortOrder: 1 };
  const group = { groupCode: 'expo', groupLabel: '会展', enabled: true, sortOrder: 1,
    items: [item, { ...item, code: 'retired', enabled: false, label: '历史渠道' }] };
  const leadChannels = channelCatalog([group, { ...group, groupCode: 'archived', enabled: false,
    items: [{ ...item, code: 'archived_item', label: '过往活动' }] }]);
  const renderBar = () => render(<InlineLeadCreateBar metadata={makeMetadata({ leadChannels })}
    readOnly={false} onCreated={vi.fn()} onClose={vi.fn()} />);
  const success = { ok: true, companyName: '样例公司', contactName: '林工', phone: makePhone(36),
    requirementText: '采购设备', productLine: 'line_beta', channelCode: item.code, warnings: [] };

  it('retains disabled groups and items for display and filtering only', () => {
    expect(channelOptions(leadChannels)).toEqual([{ value: 'expo_desk', label: '会展 / 展台咨询' }]);
    expect(channelOptions(leadChannels, true).map(v => v.value)).toEqual(['expo_desk', 'retired', 'archived_item']);
    expect(formatTwoLevelChannel('retired', null, leadChannels)).toBe('会展 / 历史渠道');
    expect(formatTwoLevelChannel('archived_item', null, leadChannels)).toBe('会展 / 过往活动');
    const referralChannels = channelCatalog([
      {
        groupCode: 'referral', groupLabel: '老客转介', enabled: true, sortOrder: 1,
        items: [
          { code: 'customer_referral', label: '客户转介绍', enabled: true, sortOrder: 1 },
          { code: 'partner_referral', label: '合作伙伴推荐', enabled: true, sortOrder: 2 },
        ],
      },
    ]);
    expect(formatTwoLevelChannel('customer_referral', null, referralChannels)).toBe('老客转介 / 客户转介绍');
    expect(formatTwoLevelChannel('partner_referral', null, referralChannels)).toBe('老客转介 / 合作伙伴推荐');
    expect(formatTwoLevelChannel('customer_referral')).toBe('老客转介 / 客户介绍');
    expect(formatTwoLevelChannel('partner_referral')).toBe('生态合作 / 合作伙伴推荐');
  });

  it('reads pasted bytes, fills all four fields, and triggers dedup and advice using the selected codes', async () => {
    const pending = createDeferred<Response>();
    const requests: Record<string, unknown> = {};
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const action = url.split(':').pop()!.split('?')[0];
      requests[action] = JSON.parse(String(init.body));
      if (action === 'prefillLeadFromMedia') return pending.promise;
      if (action === 'dedupCheck') return jsonResponse({ checked: true, duplicate: false, sources: [] });
      return jsonResponse({ productLine: 'line_beta', source: item.code, recommendedSolution: '测试方案' });
    }));
    renderBar();
    fireEvent.click(screen.getByText('图文预填'));
    const file = new File(['abc'], 'sample.png', { type: 'image/png' });
    fireEvent.paste(screen.getByLabelText('图文名片上传与粘贴区'), { clipboardData: { files: [file] } });
    expect(screen.getByText('正在识别图片内容…')).toBeTruthy();
    await waitFor(() => expect(requests.prefillLeadFromMedia).toMatchObject({
      mediaKind: 'image', mimeType: 'image/png', dataBase64: 'YWJj',
    }));
    pending.resolve(jsonResponse({ data: success }));
    for (const value of [success.companyName, success.contactName, success.phone, success.requirementText]) {
      expect(await screen.findByDisplayValue(value)).toBeTruthy();
    }
    expect(await screen.findByText(/推荐方案：测试方案/)).toBeTruthy();
    expect(requests.dedupCheck).toEqual({ phone: success.phone });
    expect(requests.suggestLead).toMatchObject({ productLine: 'line_beta', source: item.code });
  });

  it('keeps the manual draft on degradation and ignores late results when switching modes', async () => {
    const pending = createDeferred<Response>();
    const mock = vi.fn().mockImplementationOnce(() => pending.promise).mockResolvedValueOnce(jsonResponse({
      ok: false, degraded: true, message: '请手动填写关键信息',
    }));
    vi.stubGlobal('fetch', mock);
    renderBar();
    fireEvent.change(screen.getByLabelText('公司名称'), { target: { value: '手工草稿' } });
    fireEvent.click(screen.getByText('语音预填'));
    fireEvent.change(screen.getByLabelText('选择音视频文件'), {
      target: { files: [new File(['abc'], 'sample.wav', { type: 'audio/wav' })] },
    });
    expect(screen.getByText('正在转写并提取线索…')).toBeTruthy();
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByText('图文预填'));
    expect(mock.mock.calls[0][1].signal.aborted).toBe(true);
    pending.resolve(jsonResponse(success));
    fireEvent.drop(screen.getByLabelText('图文名片上传与粘贴区'), {
      dataTransfer: { files: [new File(['abc'], 'card.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByText('请手动填写关键信息')).toBeTruthy();
    expect(screen.getByDisplayValue('手工草稿')).toBeTruthy();
    expect(screen.queryByDisplayValue(success.phone)).toBeNull();
  });

  it('refuses audio beyond 6 MiB before any request', async () => {
    expect(mediaLimits.audio).toBe(6 * 1024 ** 2);
    const mock = vi.fn();
    vi.stubGlobal('fetch', mock);
    renderBar();
    fireEvent.click(screen.getByText('语音预填'));
    const file = new File(['abc'], 'sample.wav', { type: 'audio/wav' });
    Object.defineProperty(file, 'size', { value: mediaLimits.audio + 1 });
    fireEvent.change(screen.getByLabelText('选择音视频文件'), { target: { files: [file] } });
    expect(await screen.findByText(/不超过 6 MiB 的 MP3/)).toBeTruthy();
    expect(mock).not.toHaveBeenCalled();
  });

  it('uploads actual recorder chunks after stop and releases the microphone', async () => {
    const stop = vi.fn();
    const original = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
      getUserMedia: async () => ({ getTracks: () => [{ stop }] }),
    } });
    vi.stubGlobal('MediaRecorder', class {
      mimeType = 'audio/webm;codecs=opus';
      state = 'recording';
      ondataavailable!: (event: { data: Blob }) => void;
      onstop!: () => void;
      start() {}
      stop() {
        this.state = 'inactive';
        this.ondataavailable({ data: new Blob(['abc']) });
        this.onstop();
      }
    });
    const mock = vi.fn().mockResolvedValue(jsonResponse({ ok: true, transcript: '模拟转写', companyName: '语音公司' }));
    vi.stubGlobal('fetch', mock);
    try {
      renderBar();
      fireEvent.click(screen.getByText('语音预填'));
      fireEvent.click(screen.getByText('开口录音'));
      fireEvent.click(await screen.findByText(/停止并识别/));
      expect(await screen.findByDisplayValue('语音公司')).toBeTruthy();
      expect(screen.getByDisplayValue('模拟转写')).toBeTruthy();
      expect(JSON.parse(mock.mock.calls[0][1].body)).toMatchObject({
        mediaKind: 'audio', mimeType: 'audio/webm', dataBase64: 'YWJj',
      });
      expect(stop).toHaveBeenCalled();
    } finally {
      if (original) Object.defineProperty(navigator, 'mediaDevices', original);
      else Reflect.deleteProperty(navigator, 'mediaDevices');
      vi.unstubAllGlobals();
    }
  });
});
