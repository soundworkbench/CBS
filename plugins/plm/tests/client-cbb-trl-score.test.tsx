// @vitest-environment jsdom
import { chooseOption } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BomReuseScoreResult,
  BomReuseSnapshotSaveResult,
  BomReuseSnapshotsListResponse,
  ProjectTrlBottleneckResult,
  TechTrlAssessmentRecord,
  TechTrlListResponse,
} from '../src/shared/cbb-trl-score/index';
import {
  CbbTrlScoreApiError,
  CbbTrlScorePanel,
  fetchBomReuseScoreApi,
  setCbbTrlScoreApiClient,
} from '../src/client/cbb-trl-score/index';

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
  setCbbTrlScoreApiClient(null);
  vi.restoreAllMocks();
});

function setNativeValue(
  element: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const proto =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

function assertNoColoredBorderLeft(el: HTMLElement) {
  const all = el.querySelectorAll<HTMLElement>('*');
  for (const node of all) {
    const inlineStyle = node.getAttribute('style') ?? '';
    expect(inlineStyle, 'DOM must not use colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeScoreFixture(): BomReuseScoreResult {
  const customPart = {
    sapCode: '72160099',
    name: '定制铝合金前壳',
    productType: 'HALB',
    category: '结构件',
    reuseGradeLabel: '专用件',
    preferredGradeLabel: null,
    cbbCode: null,
    inPlanningCatalog: false,
    isPlanningCbb: false,
    planningCbbId: null,
    isCbbClaimed: false,
    isExplicitCbb: false,
    isPreferred: false,
    isDeFactoReused: false,
    isCbbOrReused: false,
    isNewCustom: true,
    classification: 'new_custom' as const,
    crossProductCount: 1,
    usedInFinishedProducts: ['7019997377'],
    minLevel: 1,
    totalQtyPerUnit: 1,
    unit: '件',
    isAssembly: false,
    missingMasterData: false,
  };
  const cbbPart = {
    sapCode: '72130001',
    name: '通用 128 通道采集 PCBA',
    productType: 'HALB',
    category: 'PCBA',
    reuseGradeLabel: 'CBB 复用',
    preferredGradeLabel: 'CBB',
    cbbCode: 'CBB-PCBA-01',
    inPlanningCatalog: true,
    isPlanningCbb: true,
    planningCbbId: 'CBB-SAP-72130001',
    isCbbClaimed: false,
    isExplicitCbb: true,
    isPreferred: false,
    isDeFactoReused: true,
    isCbbOrReused: true,
    isNewCustom: false,
    classification: 'cbb_reused' as const,
    crossProductCount: 4,
    usedInFinishedProducts: ['7019997377', '7019997376', '7019997375', '7019997374'],
    minLevel: 1,
    totalQtyPerUnit: 1,
    unit: '块',
    isAssembly: true,
    missingMasterData: false,
  };
  const preferredPart = {
    sapCode: '72140001',
    name: '车规级 0402 滤波电容',
    productType: 'ROH',
    category: '电子元器件',
    reuseGradeLabel: '优选标准件',
    preferredGradeLabel: '优选',
    cbbCode: null,
    inPlanningCatalog: false,
    isPlanningCbb: false,
    planningCbbId: null,
    isCbbClaimed: false,
    isExplicitCbb: false,
    isPreferred: true,
    isDeFactoReused: true,
    isCbbOrReused: true,
    isNewCustom: false,
    classification: 'cbb_and_preferred' as const,
    crossProductCount: 6,
    usedInFinishedProducts: ['7019997377', '7019997376', '7019997375', '7019997374', '7019997373', '7019997372'],
    minLevel: 2,
    totalQtyPerUnit: 24,
    unit: '颗',
    isAssembly: false,
    missingMasterData: false,
  };

  return {
    summary: {
      productSapCode: '7019997377',
      productName: 'LAB7377 工业测量设备',
      productType: 'FERT',
      projectCode: 'PROJECT-LAB-01',
      dataSource: 'sap_live',
      resolvedBomKey: '7019997377|1000|01',
      resolvedPlant: '1000',
      isFinishedProduct: true,
      formalSourceAvailable: true,
      auditStatus: 'complete',
      totalUniqueParts: 3,
      preferredPartCount: 1,
      cbbPartCount: 2,
      planningCbbPartCount: 1,
      deFactoReusedPartCount: 2,
      newCustomPartCount: 1,
      preferredRatePct: 33.33,
      cbbReuseRatePct: 66.67,
      compositeReuseRatePct: 66.67,
      newCustomRatePct: 33.33,
      reuseGrade: 'B_good',
      reuseGradeLabel: 'B 级 · 良好复用',
      gatePassRecommended: true,
      reviewRecommendation: '整机通用化水平良好，满足阶段评审基线，可持续收敛少量专用件。',
      maxDepthReached: 2,
      depthTruncated: false,
      cycleDetected: false,
      cyclePaths: [],
      totalBomLines: 3,
      scoredAt: '2026-12-10T09:00:00.000Z',
    },
    parts: [customPart, cbbPart, preferredPart],
    newCustomParts: [customPart],
  };
}

function makeTrlListFixture(): TechTrlListResponse {
  const items: TechTrlAssessmentRecord[] = [
    {
      id: 1,
      techCode: 'TECH-AC-001',
      techName: '模拟信号处理算法',
      techDomain: 'signal_processing',
      currentTrl: 4,
      targetTrlForNpi: 6,
      effectiveNpiMinTrl: 6,
      hasValidEvidence: true,
      npiBlocked: true,
      evidenceSummary: '完成实验室原理样机验证',
      linkedProjectCodes: ['PROJECT-LAB-01'],
      riskFlag: 'blocked_low_trl',
      ownerName: '算法负责人',
      assessedAt: '2026-12-10T08:00:00.000Z',
      lockVersion: 1,
      updatedByName: '研发架构师',
      evaluatedByName: '研发架构师',
      updatedByUserId: 21,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    },
    {
      id: 2,
      techCode: 'TECH-EX-002',
      techName: 'Ex ib 工业安全电路保护',
      techDomain: 'safety',
      currentTrl: 8,
      targetTrlForNpi: 6,
      effectiveNpiMinTrl: 6,
      hasValidEvidence: true,
      npiBlocked: false,
      evidenceSummary: '通过防爆认证机构型式核验',
      linkedProjectCodes: ['PROJECT-LAB-01'],
      riskFlag: 'ready_for_npi',
      ownerName: '安全合规负责人',
      assessedAt: '2026-12-10T08:00:00.000Z',
      lockVersion: 1,
      updatedByName: '研发架构师',
      evaluatedByName: '研发架构师',
      updatedByUserId: 21,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    },
  ];
  return {
    total: 2,
    summary: {
      total: 2,
      readyForNpi: 1,
      needsPreResearch: 0,
      blockedLowTrl: 1,
      avgTrl: 6,
    },
    items,
  };
}

describe('Static Hygiene & Size Guardrails', () => {
  it('enforces zero antd imports, zero border-left stripes, and strict file line limits', () => {
    const clientDir = path.resolve(__dirname, '../src/client/cbb-trl-score');
    const serverDir = path.resolve(__dirname, '../src/server/cbb-trl-score');

    for (const file of fs.readdirSync(clientDir)) {
      const text = fs.readFileSync(path.join(clientDir, file), 'utf8');
      expect(text, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      expect(text, `${file} must not use borderLeft stripe`).not.toMatch(/borderLeft|border-left/);
      if (file.endsWith('.tsx')) {
        const lines = text.split(/\r?\n/).length;
        expect(lines, `${file} must stay strictly < 550 lines`).toBeLessThan(550);
      }
    }

    for (const file of fs.readdirSync(serverDir)) {
      const text = fs.readFileSync(path.join(serverDir, file), 'utf8');
      const lines = text.split(/\r?\n/).length;
      expect(lines, `${file} must stay strictly < 600 lines`).toBeLessThan(600);
    }
  });
});

describe('CbbTrlScorePanel JSDOM Interactions', () => {
  it('scores whole-machine BOM, echoes resolved source/plant, filters dedicated new custom parts, and saves review snapshot', async () => {
    const scoreFixture = makeScoreFixture();
    const snapshotsFixture: BomReuseSnapshotsListResponse = { total: 0, items: [] };
    const onScoreBom = vi.fn().mockResolvedValue(scoreFixture);
    const onFetchSnapshots = vi.fn().mockResolvedValue(snapshotsFixture);
    const onSaveSnapshot = vi.fn().mockResolvedValue({
      snapshot: {
        id: 10,
        productSapCode: '7019997377',
        projectCode: 'PROJECT-LAB-01',
        dataSource: 'sap_live',
        resolvedBomKey: '7019997377|1000|01',
        resolvedPlant: '1000',
        depthTruncated: false,
        cycleDetected: false,
        auditStatus: 'complete',
        totalUniqueParts: 3,
        preferredPartCount: 1,
        cbbPartCount: 2,
        newCustomPartCount: 1,
        preferredRatePct: 33.33,
        cbbReuseRatePct: 66.67,
        reuseGrade: 'B_good',
        gatePassRecommended: true,
        snapshotAt: '2026-12-10T09:05:00.000Z',
        actorName: '研发架构师',
        evaluatedByName: '研发架构师',
        actorUserId: 21,
        createdAt: '2026-12-10T09:05:00.000Z',
      },
      score: scoreFixture,
    } satisfies BomReuseSnapshotSaveResult);

    await act(async () => {
      root.render(
        <CbbTrlScorePanel
          onScoreBom={onScoreBom}
          onFetchSnapshots={onFetchSnapshots}
          onSaveSnapshot={onSaveSnapshot}
        />,
      );
    });

    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((tab) => [tab.textContent, tab.title])).toEqual([
      ['复用打分', '整机 CBB 复用率打分'],
      ['技术评级', '核心技术 TRL 1–9 卡点表'],
    ]);

    const sapInput = container.querySelector<HTMLInputElement>('[data-testid="bom-reuse-sap-input"]')!;
    const projInput = container.querySelector<HTMLInputElement>('[data-testid="bom-reuse-project-input"]')!;

    await act(async () => {
      setNativeValue(sapInput, '7019997377');
      setNativeValue(projInput, 'PROJECT-LAB-01');
    });

    const scoreBtn = container.querySelector<HTMLButtonElement>('[data-testid="bom-reuse-score-btn"]')!;
    await act(async () => {
      scoreBtn.click();
    });

    expect(onScoreBom).toHaveBeenCalledWith({
      productSapCode: '7019997377',
      projectCode: 'PROJECT-LAB-01',
    });
    expect(container.querySelector('[data-testid="bom-reuse-grade-card"]')?.textContent).toContain('B');
    expect(container.textContent).toContain('7019997377|1000|01');
    expect(container.querySelector('[data-testid="kpi-new-custom-count"]')?.textContent).toBe('1');
    assertNoColoredBorderLeft(container);

    const customFilterBtn = container.querySelector<HTMLButtonElement>('[data-testid="part-filter-new_custom"]')!;
    await act(async () => {
      customFilterBtn.click();
    });
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="bom-part-row-72160099"]')).not.toBeNull();
    });
    expect(container.querySelector('[data-testid="bom-part-row-72130001"]')).toBeNull();

    const saveBtn = container.querySelector<HTMLButtonElement>('[data-testid="bom-reuse-save-snapshot-btn"]')!;
    await act(async () => {
      saveBtn.click();
    });
    expect(onSaveSnapshot).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(container.querySelector('[data-testid="snapshot-row-10"]')).not.toBeNull();
    });
  });

  it('renders TRL 1–9 segment with controlled owner role select, TRL < 6 warning, and bottleneck check', async () => {
    const trlList = makeTrlListFixture();
    const bottleneckFixture: ProjectTrlBottleneckResult = {
      projectCode: 'PROJECT-LAB-01',
      linkedCount: 2,
      minTrl: 4,
      maxTargetTrl: 6,
      effectiveNpiBaseline: 6,
      npiBlocked: true,
      missingRequiredAssessment: false,
      overallStatus: 'blocked_low_trl',
      recommendation: '木桶短板校验触发立项阻断：最低成熟度 TRL 4',
      bottleneckTechnologies: [trlList.items[0]],
      blockedTechnologies: [trlList.items[0]],
      preResearchTechnologies: [],
      technologies: trlList.items,
    };

    const onFetchTrlList = vi.fn().mockResolvedValue(trlList);
    const onCheckProjectBottleneck = vi.fn().mockResolvedValue(bottleneckFixture);
    const onCreateTrl = vi.fn().mockResolvedValue({
      ...trlList.items[0],
      id: 3,
      techCode: 'TECH-DAQ-003',
      techName: '高速 FPGA 采集卡',
      currentTrl: 3,
      ownerName: '传感前端负责人',
    });

    await act(async () => {
      root.render(
        <CbbTrlScorePanel
          defaultSegment="tech-trl"
          onFetchTrlList={onFetchTrlList}
          onCheckProjectBottleneck={onCheckProjectBottleneck}
          onCreateTrl={onCreateTrl}
        />,
      );
    });

    expect(container.querySelector('[data-testid="trl-kpi-blocked"]')?.textContent).toBe('1');
    const trlKpiGrid = container.querySelector<HTMLElement>('[data-testid="trl-kpi-grid"]');
    expect(trlKpiGrid).not.toBeNull();
    expect(trlKpiGrid?.style.gridTemplateColumns).toContain('auto-fit');
    expect(trlKpiGrid?.style.gridTemplateColumns).not.toContain('repeat(4,');
    expect(container.querySelector('[data-testid="trl-risk-badge-TECH-AC-001"]')?.textContent).toContain(
      '低 TRL 阻断立项',
    );
    expect(container.textContent).toContain('TRL < 6 立项风险提醒');
    assertNoColoredBorderLeft(container);

    const bnInput = container.querySelector<HTMLInputElement>('[data-testid="trl-bottleneck-input"]')!;
    const bnBtn = container.querySelector<HTMLButtonElement>('[data-testid="trl-bottleneck-btn"]')!;
    await act(async () => {
      setNativeValue(bnInput, 'PROJECT-LAB-01');
    });
    await act(async () => {
      bnBtn.click();
    });
    expect(onCheckProjectBottleneck).toHaveBeenCalledWith('PROJECT-LAB-01');
    expect(container.querySelector('[data-testid="trl-bottleneck-result"]')?.textContent).toContain(
      '木桶最低短板：TRL 4',
    );

    const createBtn = container.querySelector<HTMLButtonElement>('[data-testid="trl-create-btn"]')!;
    await act(async () => {
      createBtn.click();
    });
    const ownerSelect = container.querySelector<HTMLButtonElement>('[data-testid="trl-modal-owner"]')!;
    expect(ownerSelect.getAttribute('role')).toBe('combobox');

    await act(async () => {
      setNativeValue(container.querySelector<HTMLInputElement>('[data-testid="trl-modal-code"]')!, 'TECH-DAQ-003');
      setNativeValue(container.querySelector<HTMLInputElement>('[data-testid="trl-modal-name"]')!, '高速 FPGA 采集卡');
    });
    await chooseOption(container.querySelector<HTMLButtonElement>('[data-testid="trl-modal-current"]')!, '3');
    await chooseOption(ownerSelect, '传感前端负责人');

    const form = container.querySelector<HTMLFormElement>('[data-testid="tech-trl-modal"] form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(onCreateTrl).toHaveBeenCalledWith(
      expect.objectContaining({
        techCode: 'TECH-DAQ-003',
        techName: '高速 FPGA 采集卡',
        currentTrl: 3,
        ownerName: '传感前端负责人',
      }),
    );
  });

  it('unwraps NocoBase { data } and maps API errors to CbbTrlScoreApiError', async () => {
    const mockClient = {
      request: vi
        .fn()
        .mockResolvedValueOnce({ data: { data: makeScoreFixture() } })
        .mockRejectedValueOnce({
          response: {
            status: 403,
            data: { errors: [{ code: 'FORBIDDEN', message: '权限不足' }] },
          },
        }),
    };
    setCbbTrlScoreApiClient(mockClient as any);

    const ok = await fetchBomReuseScoreApi({ productSapCode: '7019997377' });
    expect(ok.summary.productSapCode).toBe('7019997377');

    await expect(fetchBomReuseScoreApi({ productSapCode: '7019997377' })).rejects.toBeInstanceOf(
      CbbTrlScoreApiError,
    );
  });
});
