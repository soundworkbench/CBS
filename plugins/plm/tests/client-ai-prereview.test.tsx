// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AiPrereviewBriefResponse,
  AiPrereviewHistoryResponse,
  AiPrereviewRunResponse,
} from '../src/shared/ai-prereview/index';
import {
  AiPrereviewApiError,
  AiPrereviewPanel,
  createAiPrereviewApi,
  type AiPrereviewApiClient,
} from '../src/client/ai-prereview/index';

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
    expect(inlineStyle, 'UI must never render colored border-left stripe').not.toMatch(
      /border-left\s*:/i,
    );
  }
}

function makeFixtureResponse(): {
  history: AiPrereviewHistoryResponse;
  runResponse: AiPrereviewRunResponse;
  briefResponse: AiPrereviewBriefResponse;
} {
  const run = {
    id: 501,
    project_id: 101,
    project_code: 'PRJ-GRID8711',
    project_name: 'GRID-08 示例项目',
    stage_code: 'PDCP' as const,
    run_mode: 'deterministic_audit' as const,
    overall_verdict: 'veto_blocked' as const,
    readiness_score: 52,
    veto_fail_count: 1,
    mandatory_missing_count: 1,
    findings_json: [
      {
        findingId: 'veto_99',
        dimension: 'prereview_checklists' as const,
        title: '一票否决项未通过：产品毛利率高于50%',
        severity: 'veto' as const,
        status: 'fail' as const,
        isVeto: true,
        evidenceStatus: 'verified' as const,
        sourceTable: 'rd_prereview_checklists',
        sourceId: '99',
        sourceRecordId: '99',
        diagnosticFlag: null,
        evidenceSummary: '当前测算毛利率为 44%，低于 50% 一票否决红线。',
        ownerRole: 'PDT经理',
        recommendedAction: '完成降本方案并更新财经沟通要素表',
      },
      {
        findingId: 'empty_rd_plm_hw_fw_compat',
        dimension: 'certs_compat' as const,
        title: 'rd_plm_hw_fw_compat 暂无实库记录',
        severity: 'info' as const,
        status: 'empty_table' as const,
        isVeto: false,
        evidenceStatus: 'empty_table' as const,
        sourceTable: 'rd_plm_hw_fw_compat',
        sourceId: 'TABLE_EMPTY',
        sourceRecordId: null,
        diagnosticFlag: 'TABLE_EMPTY' as const,
        evidenceSummary: '数据表 rd_plm_hw_fw_compat 当前为 0 条记录，如实标注空表状态，未假报通过。',
      },
    ],
    brief_markdown: '# 一页纸阶段评审高管简报 · GRID8711（PRJ-GRID8711）\n\n> 红灯 · 一票否决阻断',
    actor_user_id: 20,
    actor_name: 'PMO评审员',
    created_at: '2026-12-10T09:30:00.000Z',
  };

  const dimensions = [
    {
      dimension: 'deliverables' as const,
      label: '阶段交付件齐套度',
      sourceTables: ['rd_node_deliverables'],
      evidenceStatus: 'verified' as const,
      totalChecked: 2,
      passedCount: 1,
      failedCount: 1,
      warningCount: 0,
      summary: '必交交付件齐套率 50%（通过 1/2）。',
    },
    {
      dimension: 'certs_compat' as const,
      label: '认证有效期与软硬配套',
      sourceTables: ['rd_plm_compliance_certs', 'rd_plm_hw_fw_compat'],
      evidenceStatus: 'empty_table' as const,
      totalChecked: 0,
      passedCount: 0,
      failedCount: 0,
      warningCount: 0,
      summary: '合规认证库与软硬配套矩阵当前为空表/未建表，未假报通过。',
    },
  ];

  const vetoItems = [
    {
      itemKey: 'crit_charter_05',
      stage: '立项',
      title: '产品毛利率高于50%',
      verdict: 'fail' as const,
      passed: false,
      applicableToStage: true,
      sourceTable: 'rd_prereview_checklists',
      sourceId: '99',
      sourceRecordId: '99',
      diagnosticFlag: null,
      evidenceSummary: '毛利率 44% 未达标',
      checkedByRole: 'PDT经理',
    },
  ];

  const briefCsv = '"记录类别","阶段或维度","标题","结论状态","责任角色","真实溯源","证据摘要"\n"一票否决","立项","产品毛利率高于50%","❌ 未通过（否决阻断）","PDT经理","rd_prereview_checklists#99","毛利率 44% 未达标"';

  const runResponse: AiPrereviewRunResponse = {
    run,
    briefMarkdown: run.brief_markdown,
    briefSafeText: run.brief_markdown,
    briefCsv,
    dimensions,
    vetoItems,
    topRisks: run.findings_json,
    recommendedActions: ['【责任角色：PDT经理】完成降本方案并更新财经沟通要素表'],
    snapshotStatus: 'persisted',
  };

  const history: AiPrereviewHistoryResponse = {
    rows: [run],
    total: 1,
    projects: [
      {
        id: 101,
        project_code: 'PRJ-GRID8711',
        name: 'GRID-08 示例项目',
        stage: '计划',
      },
    ],
  };

  return {
    history,
    runResponse,
    briefResponse: {
      run,
      briefMarkdown: run.brief_markdown,
      briefSafeText: run.brief_markdown,
      briefCsv,
      dimensions,
      vetoItems,
      topRisks: run.findings_json,
      recommendedActions: runResponse.recommendedActions,
      snapshotStatus: 'persisted',
    },
  };
}

describe('Wave 3C Lane H — Client Static Guardrails', () => {
  it('contains zero antd imports and keeps every .tsx file strictly < 550 lines', () => {
    const dir = path.resolve(__dirname, '../src/client/ai-prereview');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(4);

    for (const file of files) {
      const content = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(content, `${file} must not import antd`).not.toMatch(/from\s+['"]antd['"]/);
      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount, `${file} exceeds 550 line budget (${lineCount})`).toBeLessThan(550);
      }
    }
  });
});

describe('Wave 3C Lane H — AiPrereviewPanel Behavior & API Client', () => {
  it.each([
    ['node_2_17', undefined], ['2.17', undefined], ['review_1', undefined],
    ['gate_tr1', undefined], ['custom_requirements', '需求'],
  ])('submits the actual requirements gate for %s and rejects a charter score', async (key, stage) => {
    const fixture = makeFixtureResponse();
    const api = {
      listHistory: vi.fn().mockResolvedValue(fixture.history),
      getBrief: vi.fn(),
      runPrereview: vi.fn().mockResolvedValue({
        ...fixture.runResponse, run: { ...fixture.runResponse.run, stage_code: 'node_1_13' },
      }),
    };
    await act(async () => {
      root.render(<AiPrereviewPanel api={api} initialNodeKey={key} reviewStage={stage} />);
    });
    expect(container.querySelector('[data-testid="ai-prereview-stage-select"]')?.textContent).toContain('2.17');
    await act(async () => { container.querySelector<HTMLButtonElement>('[data-testid="ai-prereview-run-btn"]')!.click(); });
    expect(api.runPrereview).toHaveBeenCalledWith(expect.objectContaining({ stage_code: 'node_2_17' }));
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('与所选评审关口不一致');
    expect(container.querySelector('[data-testid="ai-prereview-score"]')).toBeNull();
  });

  it('runs live prereview via single deep-purple button, copies Markdown & per-cell CSV, and renders without border-left stripes', async () => {
    const fixture = makeFixtureResponse();
    const runSpy = vi.fn().mockResolvedValue(fixture.runResponse);
    const historySpy = vi.fn().mockResolvedValue(fixture.history);
    const briefSpy = vi.fn().mockResolvedValue(fixture.briefResponse);
    const toastSpy = vi.fn();

    const api: AiPrereviewApiClient = {
      runPrereview: runSpy,
      listHistory: historySpy,
      getBrief: briefSpy,
    };

    await act(async () => {
      root.render(
        <AiPrereviewPanel api={api} initialStageCode="PDCP" onToast={toastSpy} />,
      );
    });

    const runBtn = container.querySelector<HTMLButtonElement>('[data-testid="ai-prereview-run-btn"]');
    expect(runBtn).not.toBeNull();
    expect(runBtn!.textContent).toContain('执行实时预审');
    expect(runBtn!.getAttribute('style')).toContain('var(--cs-brand)');

    await act(async () => {
      runBtn!.click();
    });

    expect(runSpy).toHaveBeenCalledWith({
      project_id: 101,
      project_code: 'PRJ-GRID8711',
      stage_code: 'node_3_22',
      run_mode: 'deterministic_audit',
    });
    expect(toastSpy).toHaveBeenCalled();

    expect(container.querySelector('[data-testid="ai-prereview-verdict-pill"]')?.textContent).toContain(
      '红灯 · 一票否决阻断',
    );
    expect(container.querySelector('[data-testid="ai-prereview-score"]')?.textContent).toContain('52');
    expect(container.querySelector('[data-testid="ai-prereview-veto-count"]')?.textContent).toBe('1');
    expect(container.querySelector('[data-testid="ai-prereview-veto-table"]')?.textContent).toContain(
      'rd_prereview_checklists#99',
    );
    expect(container.querySelector('[data-testid="ai-prereview-findings-list"]')?.textContent).toContain(
      'rd_plm_hw_fw_compat [诊断:TABLE_EMPTY]',
    );
    expect(container.querySelector('[data-testid="ai-prereview-findings-list"]')?.textContent).not.toContain(
      'rd_plm_hw_fw_compat#TABLE_EMPTY',
    );
    expect(container.querySelector('[data-testid="ai-prereview-dim-certs_compat"]')?.textContent).toContain(
      '空表/未建表',
    );
    expect(container.querySelector('[data-testid="ai-prereview-brief-preview"]')?.textContent).toContain(
      '一页纸阶段评审高管简报',
    );

    assertNoColoredBorderLeft(container);

    // Copy Markdown, Copy CSV, and Print buttons
    const writeTextSpy = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextSpy },
    });
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    const copyMdBtn = container.querySelector<HTMLButtonElement>('[data-testid="ai-prereview-copy-md"]')!;
    await act(async () => {
      copyMdBtn.click();
    });
    expect(writeTextSpy).toHaveBeenCalledWith(fixture.runResponse.briefMarkdown);

    const copyCsvBtn = container.querySelector<HTMLButtonElement>('[data-testid="ai-prereview-copy-safe"]')!;
    await act(async () => {
      copyCsvBtn.click();
    });
    expect(writeTextSpy).toHaveBeenCalledWith(fixture.runResponse.briefCsv);

    const printBtn = container.querySelector<HTMLButtonElement>('[data-testid="ai-prereview-print"]')!;
    await act(async () => {
      printBtn.click();
    });
    expect(printSpy).toHaveBeenCalled();

    // Load historical run brief
    const histBtn = container.querySelector<HTMLButtonElement>('[data-testid="ai-prereview-history-item-501"]')!;
    await act(async () => {
      histBtn.click();
    });
    expect(briefSpy).toHaveBeenCalledWith({ run_id: 501 });
  });

  it('wires createAiPrereviewApi actions and surfaces AiPrereviewApiError on HTTP 403', async () => {
    const reqMock = vi
      .fn()
      .mockResolvedValueOnce({ data: { data: { rows: [], total: 0, projects: [] } } })
      .mockRejectedValueOnce({
        response: { status: 403, data: { error: { code: 'FORBIDDEN', message: '无权执行预审' } } },
      });

    const api = createAiPrereviewApi({ request: reqMock } as any);
    const list = await api.listHistory({ stage_code: 'TR5' });
    expect(list.total).toBe(0);
    expect(reqMock).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'plmWorkbench:aiPrereviewHistoryList', method: 'get' }),
    );

    await expect(
      api.runPrereview({ project_code: 'PRJ-GRID8711', stage_code: 'TR5' }),
    ).rejects.toBeInstanceOf(AiPrereviewApiError);
  });
});
