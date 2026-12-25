// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { waitFor } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CadPilotDashboardResponse,
  FeishuSunsetReadinessReport,
  SapWritebackListResponse,
  SapWritebackStagingRecord,
} from '../src/shared/wave4-readiness/index';
import {
  Wave4ReadinessPanel,
  type Wave4ReadinessApiClient,
} from '../src/client/wave4-readiness/index';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  vi.restoreAllMocks();
});

function assertNoColoredBorderLeft(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM inline style must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeFixtureApi(): {
  api: Wave4ReadinessApiClient;
  approveSpy: ReturnType<typeof vi.fn>;
  dryRunSpy: ReturnType<typeof vi.fn>;
  verifyCadSpy: ReturnType<typeof vi.fn>;
} {
  const validatedRec: SapWritebackStagingRecord = {
    id: 1,
    staging_code: 'SAPWB-20261210-AA01',
    operation_type: 'create_material',
    target_sap_code: '5016000210',
    payload_json: { product_type: 'HALB', name: '阵列采集主控板 PCBA' },
    validation_errors_json: [],
    dry_run_diff_json: {
      mode: 'READ_ONLY_DRYRUN',
      sapLiveWriteEnabled: false,
      sapOutboundHttpCalls: 0,
      targetSapCode: '5016000210',
      operationType: 'create_material',
      partExistsInLocalPlm: false,
      localPartLifecycle: null,
      fieldDiffs: [
        { field: 'name', localPlmValue: null, proposedSapValue: '阵列采集主控板 PCBA', changeType: 'add' },
      ],
      bomDiffs: [],
      summary: '本地只读预检通过，零 SAP 写请求外发。',
      simulatedAt: '2031-12-10T03:00:00.000Z',
    },
    status: 'validated',
    submitted_by_user_id: 101,
    submitted_by_name: '研发工程师',
    approved_by_user_id: null,
    approved_by_name: null,
    lock_version: 1,
    created_at: '2031-12-10T03:00:00.000Z',
    updated_at: '2031-12-10T03:00:00.000Z',
  };

  const approvedRec: SapWritebackStagingRecord = {
    ...validatedRec,
    id: 2,
    staging_code: 'SAPWB-20261210-BB02',
    status: 'approved_for_dryrun',
    approved_by_user_id: 202,
    approved_by_name: '研发构建工程师',
    lock_version: 2,
  };

  const sapListResp: SapWritebackListResponse = {
    rows: [validatedRec, approvedRec],
    total: 2,
    countsByStatus: {
      draft: 0,
      validated: 1,
      approved_for_dryrun: 1,
      dryrun_passed: 0,
      blocked: 0,
    },
    permissions: {
      canApproveSapWriteback: true,
      canExecuteDryRun: true,
      currentUserId: 202,
    },
    sapReadOnlyGuard: {
      mode: 'READ_ONLY_DRYRUN',
      liveWriteEnabled: false,
      bannerText: 'SAP 现网处于严格只读保护模式：仅本地预检与双签预演。',
    },
  };

  const sunsetReport: FeishuSunsetReadinessReport = {
    overallScore: 72.5,
    readinessLevel: 'parallel_transition',
    readinessLabel: '双轨并行收尾期（尚有 12 个存量飞书项目自然收尾中）',
    unverifiedTables: [],
    blockingReasons: ['尚有 12 个存量飞书项目自然收尾中'],
    projectBreakdown: {
      totalProductionProjects: 90,
      nativeProjectCount: 8,
      nativeOpenCount: 8,
      nativeClosedCount: 0,
      legacyFeishuTotalCount: 82,
      legacyFeishuOpenCount: 12,
      legacyFeishuClosedCount: 70,
      testProjectCount: 2,
    },
    checks: [
      {
        key: 'native_project_creation',
        label: '原生 IPD 引擎建项占比',
        description: '新开研发项目全面切换至原生 IPD 引擎建项',
        sourceTable: 'rd_projects',
        dataVerified: true,
        numerator: 8,
        denominator: 20,
        attainmentRate: 40,
        weight: 20,
        status: 'in_progress',
        evidenceText: '原生 IPD 项目 8 个，存量飞书项目 82 个',
      },
      {
        key: 'stage_gate_review',
        label: '原生阶段评审点核验',
        description: '阶段评审准出核验',
        sourceTable: 'rd_workflow_nodes',
        dataVerified: true,
        numerator: 16,
        denominator: 20,
        attainmentRate: 80,
        weight: 20,
        status: 'ready',
        evidenceText: '原生评审节点 20 个，已推进 16 个',
      },
      {
        key: 'wbs_tasks',
        label: 'WBS 研发任务承接率',
        description: 'WBS 任务树承接',
        sourceTable: 'rd_ipd_tasks',
        dataVerified: true,
        numerator: 7,
        denominator: 8,
        attainmentRate: 87.5,
        weight: 15,
        status: 'ready',
        evidenceText: '覆盖 7/8 个原生项目',
      },
      {
        key: 'unified_issues',
        label: '统一缺陷与客诉纳管闭环',
        description: '统一缺陷池',
        sourceTable: 'rd_ipd_issues',
        dataVerified: true,
        numerator: 18,
        denominator: 20,
        attainmentRate: 90,
        weight: 15,
        status: 'ready',
        evidenceText: '共 20 条问题，已定级 18 条',
      },
      {
        key: 'daily_timesheets',
        label: '每日工时覆盖率',
        description: '每日工时填报',
        sourceTable: 'rd_ipd_timesheets',
        dataVerified: true,
        numerator: 6,
        denominator: 8,
        attainmentRate: 75,
        weight: 15,
        status: 'in_progress',
        evidenceText: '覆盖 6/8 个原生项目',
      },
      {
        key: 'vault_real_drawings',
        label: '电子仓真实受控图纸达标率',
        description: '电子仓真实图纸',
        sourceTable: 'rd_plm_files',
        dataVerified: true,
        numerator: 45,
        denominator: 50,
        attainmentRate: 90,
        weight: 15,
        status: 'ready',
        evidenceText: '受控工程图纸 50 份，实文件核验 45 份',
      },
    ],
    computedAt: '2031-12-10T04:00:00.000Z',
    dataIntegrityNote: '100% 实时聚合自现网 6 张核心库表。',
  };

  const cadDashboard: CadPilotDashboardResponse = {
    rows: [
      {
        id: 11,
        agent_code: 'ORCAD-LAB-01',
        cad_tool: 'orcad_cis',
        workstation_alias: 'EE-WS-01',
        os_version: 'Windows 11 Pro',
        cad_version: 'OrCAD 17.4',
        plugin_version: '1.0.0',
        db_view_verified: true,
        checkin_smoke_passed: false,
        reported_db_view_ok: true,
        reported_checkin_smoke_ok: false,
        registered_by_user_id: 101,
        registered_by_name: '研发工程师',
        verified_by_user_id: 202,
        verified_by_name: '研发构建工程师',
        status: 'pilot_verified',
        last_heartbeat_at: '2031-12-10T04:10:00.000Z',
        notes: 'v_plm_ecad_parts 只读核验通过',
        lock_version: 2,
        created_at: '2031-12-10T03:00:00.000Z',
        updated_at: '2031-12-10T04:10:00.000Z',
      },
    ],
    total: 1,
    permissions: {
      canVerifyCadPilot: true,
      currentUserId: 202,
    },
    toolCoverage: [
      { cad_tool: 'solidworks', label: 'SolidWorks (机械 3D)', integrationMode: 'desktop_agent', totalAgents: 0, onlineAgents: 0, verifiedAgents: 0, offlineAgents: 0, covered: false },
      { cad_tool: 'ug_nx', label: 'UG / NX (机械 3D)', integrationMode: 'desktop_agent', totalAgents: 0, onlineAgents: 0, verifiedAgents: 0, offlineAgents: 0, covered: false },
      { cad_tool: 'orcad_cis', label: 'Cadence OrCAD CIS (原理图)', integrationMode: 'ecad_sql_view', totalAgents: 1, onlineAgents: 1, verifiedAgents: 1, offlineAgents: 0, covered: true },
      { cad_tool: 'altium_dblib', label: 'Altium Designer DbLib (原理图/PCB)', integrationMode: 'ecad_sql_view', totalAgents: 0, onlineAgents: 0, verifiedAgents: 0, offlineAgents: 0, covered: false },
    ],
    coveredToolsCount: 1,
    totalToolsCount: 4,
    coverageRate: 25,
  };

  const approveSpy = vi.fn(async () => ({ ...validatedRec, status: 'approved_for_dryrun' as const, lock_version: 2 }));
  const dryRunSpy = vi.fn(async () => ({ ...approvedRec, status: 'dryrun_passed' as const, lock_version: 3 }));
  const verifyCadSpy = vi.fn(async () => ({ ...cadDashboard.rows[0]!, checkin_smoke_passed: true, lock_version: 3 }));

  const api: Wave4ReadinessApiClient = {
    listSapWriteback: vi.fn(async () => sapListResp),
    createSapWriteback: vi.fn(async () => validatedRec),
    revalidateSapWriteback: vi.fn(async () => validatedRec),
    approveSapWriteback: approveSpy,
    dryRunSapWriteback: dryRunSpy,
    getFeishuSunsetReadiness: vi.fn(async () => sunsetReport),
    listCadPilots: vi.fn(async () => cadDashboard),
    registerCadPilot: vi.fn(async () => cadDashboard.rows[0]!),
    heartbeatCadPilot: vi.fn(async () => cadDashboard.rows[0]!),
    verifyCadPilot: verifyCadSpy,
  };

  return { api, approveSpy, dryRunSpy, verifyCadSpy };
}

describe('Wave4ReadinessPanel (JSDOM)', () => {
  it('renders SAP read-only guard badge, staging queue, and wires approve/dryrun actions', async () => {
    const { api, approveSpy, dryRunSpy } = makeFixtureApi();
    const toasts: string[] = [];

    await act(async () => {
      root.render(<Wave4ReadinessPanel api={api} onToast={(m) => toasts.push(m)} />);
    });

    const badge = container.querySelector('[data-testid="sap-readonly-guard-badge"]');
    expect(badge?.textContent).toContain('SAP 现网只读保护模式');
    const approveBtn = await waitFor(() => {
      expect(container.textContent).toContain('SAPWB-20261210-AA01');
      const btn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('双签审批'),
      );
      expect(btn).toBeTruthy();
      return btn!;
    });
    await act(async () => {
      approveBtn.click();
    });
    expect(approveSpy).toHaveBeenCalledWith({ id: 1, expected_lock_version: 1 });

    const dryRunBtn = await waitFor(() => {
      const btn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('执行只读预演'),
      );
      expect(btn).toBeTruthy();
      return btn!;
    });
    await act(async () => {
      dryRunBtn.click();
    });
    expect(dryRunSpy).toHaveBeenCalledWith({ id: 2, expected_lock_version: 2 });
    expect(toasts.length).toBeGreaterThanOrEqual(2);
    assertNoColoredBorderLeft(container);
  });

  it('switches to Feishu Sunset Readiness tab and displays real score, blockers & all 6 checks', async () => {
    const { api } = makeFixtureApi();
    await act(async () => {
      root.render(<Wave4ReadinessPanel api={api} />);
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="wave4-tab-feishu-sunset"]')!.click();
    });

    expect(container.querySelector('[data-testid="feishu-sunset-score"]')?.textContent).toContain('72.5%');
    expect(container.querySelector('[data-testid="feishu-sunset-blockers"]')?.textContent).toContain('12');
    expect(container.querySelector('[data-testid="sunset-check-native_project_creation"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="sunset-check-vault_real_drawings"]')).toBeTruthy();
    assertNoColoredBorderLeft(container);
  });

  it('switches to 4-CAD Pilot tab, shows self-reported vs authoritative verification, and toggles verify', async () => {
    const { api, verifyCadSpy } = makeFixtureApi();
    await act(async () => {
      root.render(<Wave4ReadinessPanel api={api} initialTab="cad-pilot" />);
    });

    expect(container.querySelector('[data-testid="cad-pilot-coverage-rate"]')?.textContent).toContain('1 / 4');
    expect(container.textContent).toContain('验收人：研发构建工程师');
    expect(container.textContent).toContain('cad-pilot-windows-check.ps1');

    const smokeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('文件检入测试通过'),
    );
    await act(async () => {
      smokeBtn!.click();
    });
    expect(verifyCadSpy).toHaveBeenCalledWith({
      id: 11,
      expected_lock_version: 2,
      checkin_smoke_passed: true,
    });
    assertNoColoredBorderLeft(container);
  });

  it('hides SAP approve/dryrun and CAD verify buttons when server permissions deny them (P0-2)', async () => {
    const { api } = makeFixtureApi();
    const baseSap = await api.listSapWriteback();
    const baseCad = await api.listCadPilots();
    api.listSapWriteback = vi.fn(async () => ({
      ...baseSap,
      permissions: { canApproveSapWriteback: false, canExecuteDryRun: false, currentUserId: 101 },
    }));
    api.listCadPilots = vi.fn(async () => ({
      ...baseCad,
      permissions: { canVerifyCadPilot: false, currentUserId: 101 },
    }));

    await act(async () => {
      root.render(<Wave4ReadinessPanel api={api} />);
    });
    expect(container.querySelector('[data-testid="sap-approve-locked-1"]')?.textContent).toContain('提交人不能审批自己的预演单');
    expect(container.querySelector('[data-testid="sap-dryrun-locked-2"]')?.textContent).toContain('系统管理员或平台管理员');

    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-testid="wave4-tab-cad-pilot"]')!.click();
    });
    expect(container.querySelector('[data-testid="cad-verify-locked-11"]')?.textContent).toContain('系统管理员或平台管理员');
    assertNoColoredBorderLeft(container);
  });

  it('enforces zero antd imports, <550 lines per .tsx file, and zero border-left stripe across client/wave4-readiness', () => {
    const clientDir = path.resolve(__dirname, '../src/client/wave4-readiness');
    for (const file of fs.readdirSync(clientDir)) {
      if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;
      const content = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(content, `${file} must not use colored borderLeft`).not.toMatch(/\bborderLeft\b|border-left/i);
      if (file.endsWith('.tsx')) {
        const lines = content.split(/\r?\n/).length;
        expect(lines, `client/${file} must be < 550 lines`).toBeLessThan(550);
      }
    }
  });
});

import { fireEvent, within } from '@testing-library/dom';
import { SunsetCommand } from '../src/client/wave4-readiness';
import { readInitialRoute } from '../src/client/components/useWorkbenchRouter';
import { pages } from '../src/client/api/routeCache';
import { sunsetLabels, type SunsetKey } from '../src/shared/wave4-readiness/sunset';
import { MonthlyCard } from '../src/client/ipd-ops/MonthlyCard';

it('mounts sunset at its prefetched route and confirms each audited change in an AlertDialog', async () => {
  expect(pages.sunset.path).toBe('/plm/sunset');
  expect(readInitialRoute(undefined, { pathname: pages.sunset.path, hash: '' }))
    .toMatchObject({ nav: 'admin', queryParams: { tab: 'sunset' } });
  const report = await makeFixtureApi().api.getFeishuSunsetReadiness();
  const flags = { allLogin: false, liveCards: false, nativeOnly: false, legacySync: true };
  const changes: any[] = [];
  const request = vi.fn(async ({ url, data }) => {
    if (url === 'plmWorkbench:feishuSunsetReadiness') return { data: { ...report, canManage: true } };
    if (url === 'plmWorkbench:feishuSunsetUpdate') {
      changes.push({ ...data, before: !data.enabled, operator: '13', time: report.computedAt });
      flags[data.key as SunsetKey] = data.enabled;
    }
    return { data: { flags: { ...flags }, version: changes.length, audit: [...changes] } };
  });
  await act(async () => root.render(<SunsetCommand apiClient={{ request } as any} />));
  const scenarioLinks = await waitFor(() => {
    const links = container.querySelectorAll('[data-testid^="sunset-check-"] a');
    expect(links).toHaveLength(5);
    return links;
  });
  expect(scenarioLinks[4].getAttribute('href')).toBe('/plm/ipd/timesheet');
  const controls = within(container).getAllByRole('switch');
  expect(controls).toHaveLength(4);
  for (const [i, control] of controls.entries()) {
    const key = (Object.keys(sunsetLabels) as SunsetKey[])[i];
    await act(async () => control.click());
    const dialog = within(within(document.body).getByRole('alertdialog'));
    expect(dialog.getByText('确认变更').hasAttribute('disabled')).toBe(true);
    expect(changes).toHaveLength(i);
    await act(async () => { fireEvent.change(dialog.getByLabelText('变更原因'), { target: { value: '切换验证' } }); });
    await act(async () => dialog.getByText('确认变更').click());
    expect(changes[i]).toMatchObject({ key, version: i, reason: '切换验证' });
    expect(control.getAttribute('aria-checked')).toBe(String(flags[key]));
  }
  expect(container.textContent).toContain('操作人 #13');
  assertNoColoredBorderLeft(container);
});

it('shows a scoped monthly export and hides reminders for members', async () => {
  const request = vi.fn().mockResolvedValue({ data: {
    scope: 'self', month: '2031-12', coverage: 100, submitted: 1, expected: 1, onsiteDays: 2,
    missingCount: 0, canRemind: false, live: false,
  } });
  await act(async () => root.render(<MonthlyCard client={{ request }} revision={0} />));
  expect(container.textContent).toContain('仅可查看及导出本人数据');
  expect(container.textContent).toContain('2 人天');
  expect(container.textContent).not.toContain('一键提醒');
  expect(within(container).getByRole('button', { name: /导出月度核算表/ })).toBeTruthy();
});
