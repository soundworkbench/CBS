// @vitest-environment jsdom
import { chooseOption, inspectOptions } from './rd-select';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bindIpdDeliverable,
  createIpdComment,
  createIpdProject,
  CreateProjectWizard,
  decideIpdTr,
  DEFAULT_IPD_TEMPLATES,
  EditableNodeDrawer,
  evaluateIpdTr,
  FeishuCardDrawer,
  fetchIpdTemplates,
  IpdApiError,
  sendIpdFeishuCard,
  setIpdApiClient,
  toggleIpdPreReview,
  TrGatePanel,
  updateIpdNode,
  type CreateNativeProjectInput,
  type CreateNativeProjectResult,
  type IpdPlmCandidateArtifact,
  type IpdTemplate,
  type IpdTrGateVerdict,
  type IpdWorkflowNodeDetail,
  type UpdateWorkflowNodeInput,
  type UpdateWorkflowNodeResult,
} from '../src/client/ipd/index.js';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Constructed dynamically so this test file itself never contains literal forbidden terms.
const FORBIDDEN_GATE_TERM = '\u95e8\u7981';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  setIpdApiClient(null);
  window.localStorage.clear();
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  delete (globalThis as unknown as { NocoBaseClient?: unknown }).NocoBaseClient;
  vi.restoreAllMocks();
});

function setNativeInputValue(
  el: HTMLInputElement,
  value: string,
): void {
  const proto = HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function makeNativeNode(
  overrides: Partial<IpdWorkflowNodeDetail> = {},
): IpdWorkflowNodeDetail {
  return {
    id: 'node-tr5',
    projectWorkItemId: 'NAT-GRID8711',
    projectName: 'GRID8711 Pro 工业监视器',
    nodeKey: 'gate_tr5',
    code: 'TR5',
    name: 'DVT 研发交付评审',
    stageKey: 'verify',
    stageLabel: '验证',
    laneKey: 'gate',
    laneLabel: '评审关口',
    nodeType: 'gate',
    status: 'pre_review',
    source: 'native',
    ownerRole: 'TR评审专家',
    isTailoredOut: false,
    plannedStart: '2026-11-18',
    plannedEnd: '2026-12-20',
    actualStart: '2026-11-20',
    actualEnd: null,
    progressDone: 1,
    progressTotal: 2,
    lockVersion: 3,
    preReviewStage: 'DVT',
    autoRules: ['ebom_frozen', 'markups_closed', 'dvt_critical_zero'],
    foolproofTip: '同库硬核验：EBOM 基线冻结 + 3D 批注清零 + S0/S1 缺陷清零',
    deliverables: [
      {
        id: 'del-ebom-1',
        projectWorkItemId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        deliverableName: 'GRID8711-Pro 整机 EBOM 基线 v2.4',
        artifactKind: 'ebom_baseline',
        artifactRefId: 'plm-ebom-24',
        isRequired: true,
        autoCheckRule: 'ebom_frozen',
        lastVerifiedStatus: 'pass',
        lastVerifiedAt: '2026-12-10T09:00:00Z',
        boundByUserId: 'usr-hw-01',
        boundByRole: '硬件工程师',
        note: 'SAP 6 级展开 · 已冻结',
      },
    ],
    criteria: [
      {
        id: 'crit-manual-1',
        projectWorkItemId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        itemKey: 'sap_dedup',
        stage: 'DVT',
        sortOrder: 1,
        title: '新增物料已完成 SAP 复用查重与编码核对',
        isVeto: false,
        checkMode: 'manual',
        relatedDocs: [],
        criteriaPrompt: '核对物料编码',
        verdict: 'pending',
        isChecked: false,
        checkedByRole: null,
        checkedByUserId: null,
        checkedAt: null,
        evidenceNote: null,
      },
      {
        id: 'crit-auto-1',
        projectWorkItemId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        itemKey: 'dvt_zero',
        stage: 'DVT',
        sortOrder: 2,
        title: 'DVT 致命 / 严重缺陷清零',
        isVeto: true,
        checkMode: 'auto_plm',
        autoRule: 'dvt_critical_zero',
        relatedDocs: [],
        criteriaPrompt: 'PLM 自动核验',
        verdict: 'fail',
        isChecked: true, // Intentionally true while verdict === 'fail' to verify P2-10 fix!
        checkedByRole: null,
        checkedByUserId: null,
        checkedAt: null,
        evidenceNote: null,
      },
    ],
    comments: [
      {
        id: 'cmt-1',
        projectWorkItemId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        authorUserId: 'usr-pmo-01',
        authorRole: 'PMO',
        mentionRoles: [],
        body: 'EBOM v2.4 已冻结，等待 #DVT-042 复测闭环。',
        sourceChannel: 'workbench',
        feishuMessageId: null,
        createdAt: '2026-12-10T10:18:00Z',
      },
    ],
    auditLogs: [
      {
        id: 'aud-1',
        projectWorkItemId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        action: 'feishu_callback',
        actorUserId: 'usr-qa-02',
        actorRole: '测试负责人',
        sourceChannel: 'feishu_card',
        summary: '通过飞书卡片回报温箱复测进展',
        beforeJson: null,
        afterJson: null,
        idempotencyKey: 'idem-001',
        createdAt: '2026-12-10T11:42:00Z',
      },
    ],
    ...overrides,
  };
}

const SAMPLE_PLM_CANDIDATES: IpdPlmCandidateArtifact[] = [
  {
    deliverableName: 'GRID8711_Housing_ASM_RevC.step',
    artifactKind: 'vault_file_3d',
    artifactRefId: 'plm-step-06',
    autoCheckRule: 'markups_closed',
    note: '0 条未闭环 3D 批注',
    previewStatus: 'pass',
  },
];

function makeTrackATrVerdict(
  canPass: boolean,
  overrides: Partial<IpdTrGateVerdict> = {},
): IpdTrGateVerdict {
  const blocker = {
    code: 'PLM_DVT_CRITICAL_OPEN',
    source: 'plm_auto' as const,
    label: 'PLM S0 致命 / S1 严重质量缺陷清零',
    isVeto: true,
    detail: '存在 1 项严重缺陷 #DVT-042 未闭环',
    autoRule: 'dvt_critical_zero' as const,
  };
  return {
    projectId: 'NAT-GRID8711',
    nodeKey: 'gate_tr5',
    nodeName: 'DVT 研发交付评审',
    stageName: 'DVT',
    canPass,
    blockers: canPass ? [] : [blocker],
    vetoFailures: canPass ? [] : [blocker],
    checks: [
      {
        key: 'plm:ebom_frozen',
        source: 'plm_auto',
        label: 'PLM EBOM 阶段基线已冻结',
        status: 'pass',
        isVeto: true,
        autoRule: 'ebom_frozen',
        detail: '已冻结 v2.4，0 条未闭环 ECR',
      },
      {
        key: 'plm:markups_closed',
        source: 'plm_auto',
        label: '3D 受控图档评审批注已全部闭环',
        status: 'pass',
        isVeto: false,
        autoRule: 'markups_closed',
        detail: '0 条未关闭结构批注',
      },
      {
        key: 'plm:dvt_critical_zero',
        source: 'plm_auto',
        label: 'PLM S0 致命 / S1 严重质量缺陷清零',
        status: canPass ? 'pass' : 'fail',
        isVeto: true,
        autoRule: 'dvt_critical_zero',
        detail: canPass ? '致命/严重缺陷已清零' : '存在 1 项严重缺陷 #DVT-042 未闭环',
      },
      {
        key: 'prereview:sap_dedup',
        source: 'prereview_checklist',
        label: 'PMO 预评审自检清单',
        status: 'pass',
        isVeto: false,
        detail: '人工自检项全部确认',
      },
      {
        key: 'plm:vault_released',
        source: 'plm_auto',
        label: 'PLM 受控电子仓/外发包已发布生效',
        status: 'pass',
        isVeto: false,
        autoRule: 'vault_released',
        detail: '受控发包 SHA-256 校验通过',
      },
    ],
    summary: {
      totalChecks: 5,
      passedChecks: canPass ? 5 : 4,
      failedChecks: canPass ? 0 : 1,
      pendingChecks: 0,
      vetoFailureCount: canPass ? 0 : 1,
    },
    evaluatedAt: '2026-12-10T12:00:00Z',
    ...overrides,
  };
}

describe('CreateProjectWizard (Track A .strict() DTO, Server Template Resync, No Fake Product IDs)', () => {
  it.each([true, false])('renders six optional reviews and submits only filled dates (filled=%s)', async (filled) => {
    const onSubmit = vi.fn();
    await act(async () => {
      root.render(<CreateProjectWizard open defaultName="合成项目" templates={[...DEFAULT_IPD_TEMPLATES]}
        onClose={vi.fn()} onSubmit={onSubmit} />);
    });
    const next = container.querySelector<HTMLButtonElement>('[data-testid="wizard-btn-next"]')!;
    await act(async () => next.click());
    await act(async () => next.click());
    const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="date"]'));
    expect(inputs.map(input => input.closest('label')?.textContent)).toEqual([
      '任务书评审（立项）', '市场评审（概念）', '研发评审（计划）',
      'EVT验证评审（开发）', 'DVT交付评审（验证）', '发布（发布评审）',
    ]);
    expect(inputs.every(input => !input.required && !input.value)).toBe(true);
    const dates = {
      node_1_13: '2027-01-01', node_2_17: '2027-02-01', node_3_22: '2027-03-01',
      node_4_17: '2027-04-01', node_5_24: '2027-05-01', node_6_15: '2027-06-01',
    };
    if (filled) {
      await act(async () => {
        Object.values(dates).forEach((date, i) => setNativeInputValue(inputs[i], date));
      });
    }
    await act(async () => next.click());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.milestonePlannedEnds).toEqual(filled ? dates : undefined);
    expect(payload.plannedReleaseDate).toBe(filled ? dates.node_6_15 : null);
  });

  it('defaults planningProductCode to null (no fake IDs), validates milestones, locks mandatory gates, and submits Track A payload once', async () => {
    let resolveSubmit!: (val: CreateNativeProjectResult) => void;
    const onSubmit = vi.fn(
      (_input: CreateNativeProjectInput) =>
        new Promise<CreateNativeProjectResult>((resolve) => {
          resolveSubmit = resolve;
        }),
    );
    const onCreated = vi.fn();
    const onClose = vi.fn();

    await act(async () => {
      root.render(
        <CreateProjectWizard
          open
          templates={[...DEFAULT_IPD_TEMPLATES]}
          onClose={onClose}
          onSubmit={onSubmit}
          onCreated={onCreated}
        />,
      );
    });

    const nextBtn = container.querySelector('[data-testid="wizard-btn-next"]') as HTMLButtonElement;
    await act(async () => {
      nextBtn.click();
    });
    expect(container.querySelector('[data-testid="wizard-validation-error"]')?.textContent).toContain('项目名称');

    const nameInput = container.querySelector('[data-testid="wizard-input-name"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, 'GRID8811 便携防护监视器');
    });

    // Switch to B grade (optional activities tailored out, mandatory gates locked)
    await act(async () => {
      (container.querySelector('[data-testid="wizard-grade-B"]') as HTMLButtonElement).click();
    });
    await act(async () => {
      nextBtn.click();
    });

    // Default template is the new 6-stage/144-node flow; switch to legacy pdp_demo_v1 for 24-node tailoring checks
    const defaultTplBtn = container.querySelector('[data-testid="wizard-template-ipd_product_dev_flow_20260923"]') as HTMLButtonElement;
    expect(defaultTplBtn?.getAttribute('aria-pressed')).toBe('true');
    await act(async () => {
      (container.querySelector('[data-testid="wizard-template-pdp_demo_v1"]') as HTMLButtonElement).click();
    });

    const tr5GateChk = container.querySelector('[data-testid="wizard-tailor-checkbox-gate_tr5"]') as HTMLInputElement;
    expect(tr5GateChk.disabled).toBe(true);
    expect(tr5GateChk.checked).toBe(true);

    // Optional S/A activity verify_3 is unchecked & toggleable on B grade
    const dfmChk = container.querySelector('[data-testid="wizard-tailor-checkbox-verify_3"]') as HTMLInputElement;
    expect(dfmChk.disabled).toBe(false);
    expect(dfmChk.checked).toBe(false);

    // Advance to Step 3 and test chronological milestone validation
    await act(async () => {
      nextBtn.click();
    });
    const planInput = container.querySelector<HTMLInputElement>('[data-testid="wizard-milestone-node_3_22"]')!;
    const gaInput = container.querySelector<HTMLInputElement>('[data-testid="wizard-milestone-node_6_15"]')!;
    const originalGa = '2027-06-01';
    await act(async () => {
      setNativeInputValue(planInput, '2027-03-01');
      setNativeInputValue(gaInput, '2020-01-01');
    });
    await act(async () => {
      nextBtn.click();
    });
    expect(container.querySelector('[data-testid="wizard-validation-error"]')?.textContent).toContain('不可早于');

    // Restore valid GA date and test double-submit guard
    await act(async () => {
      setNativeInputValue(gaInput, originalGa);
    });
    await act(async () => {
      nextBtn.click();
      nextBtn.click();
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.milestonePlannedEnds).toEqual({ node_3_22: '2027-03-01', node_6_15: originalGa });
    expect(payload).toEqual(
      expect.objectContaining({
        name: 'GRID8811 便携防护监视器',
        lineName: '数采传感',
        grade: 'B',
        templateKey: 'pdp_demo_v1',
        planningProductCode: null,
        plannedReleaseDate: originalGa,
        isKeyProject: false,
        projectCategory: '进行中',
      }),
    );
    expect(payload.tailoredOutNodeKeys).toContain('verify_3');
    expect(payload.tailoredOutNodeKeys).not.toContain('gate_tr5');
    // Ensure zero legacy/non-strict keys
    expect('projectLevel' in (payload as unknown as Record<string, unknown>)).toBe(false);
    expect('enabledNodeKeys' in (payload as unknown as Record<string, unknown>)).toBe(false);

    await act(async () => {
      resolveSubmit({
        project: {
          workItemId: 'NAT-NEW-01',
          name: payload.name,
          lineName: payload.lineName,
          templateKey: payload.templateKey,
          templateName: 'PDP',
          source: 'native',
          grade: 'B',
          planningProductCode: null,
          lpdtRoleCode: payload.lpdtRoleCode ?? null,
          stage: '立项',
          status: 'open',
          plannedReleaseDate: originalGa,
          lockVersion: 1,
        },
        nodes: [],
        activeNodeCount: 16,
        tailoredOutNodeCount: 7,
        checklistItemCount: 20,
        auditLog: makeNativeNode().auditLogs[0],
      });
    });
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resyncs templateKey and enabledNodeKeys when server templates load asynchronously', async () => {
    const serverTemplate: IpdTemplate = {
      templateKey: 'custom_srv_v3',
      name: '服务端定制模板 V3',
      category: 'PDP',
      version: '3.0',
      isActive: true,
      phases: [{ key: 'charter', label: '立项', order: 1 }],
      lanes: [{ key: 'gate', label: '评审关口', order: 1 }],
      nodes: [
        {
          nodeKey: 'srv_gate_only',
          code: 'SRV-G1',
          name: '服务端必选评审',
          phaseKey: 'charter',
          phaseLabel: '立项',
          laneKey: 'gate',
          nodeType: 'gate',
          ownerRole: 'PMO',
          order: 1,
          mandatoryGrades: ['S', 'A', 'B'],
          predecessors: [],
          successors: [],
        },
      ],
    };

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ data: { templates: [serverTemplate] } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await act(async () => {
      root.render(<CreateProjectWizard open onClose={vi.fn()} />);
    });

    const nameInput = container.querySelector('[data-testid="wizard-input-name"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(nameInput, '服务端模板测试项目');
    });
    await act(async () => {
      (container.querySelector('[data-testid="wizard-btn-next"]') as HTMLButtonElement).click();
    });

    const srvChk = container.querySelector('[data-testid="wizard-tailor-checkbox-srv_gate_only"]') as HTMLInputElement;
    expect(srvChk).not.toBeNull();
    expect(srvChk.disabled).toBe(true);
    expect(srvChk.checked).toBe(true);
    expect(container.querySelector('[data-testid="wizard-enabled-count"]')?.textContent).toContain('1 / 1');
  });
});

describe('TrGatePanel (P0 Track A Verdict Contract & P1-3 Stale Evaluation Race)', () => {
  it('handles Track A backend verdict (canPass:false, status:fail, vetoFailures) without crashing and blocks approval', async () => {
    const decideTr = vi.fn();
    await act(async () => {
      root.render(
        <TrGatePanel
          projectId="NAT-GRID8711"
          nodeKey="gate_tr5"
          lockVersion={4}
          verdict={makeTrackATrVerdict(false)}
          api={{ decideTr }}
        />,
      );
    });

    expect(container.querySelector('[data-testid="tr-verdict-title"]')?.textContent).toContain('暂不可放行');
    expect(container.querySelector('[data-testid="tr-verdict-title"]')?.textContent).toContain('一票否决');
    expect(container.querySelector('[data-testid="tr-check-status-plm:dvt_critical_zero"]')?.textContent).toContain('不通过');

    const approveBtn = container.querySelector('[data-testid="tr-btn-approve"]') as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(true);
    await act(async () => {
      approveBtn.click();
    });
    expect(decideTr).not.toHaveBeenCalled();

    // Reject requires a non-empty comment
    const rejectBtn = container.querySelector('[data-testid="tr-btn-reject"]') as HTMLButtonElement;
    await act(async () => {
      rejectBtn.click();
    });
    expect(decideTr).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="tr-feedback-banner"]')?.textContent).toContain('整改要求');
  });

  it('ignores out-of-order stale evaluateTr response when switching nodes and approves the current node only', async () => {
    let resolveNodeA!: (v: IpdTrGateVerdict) => void;
    let resolveNodeB!: (v: IpdTrGateVerdict) => void;

    const evaluateTr = vi.fn(
      (params: { projectId: string; nodeKey: string }) =>
        new Promise<IpdTrGateVerdict>((resolve) => {
          if (params.nodeKey === 'gate_tr4') resolveNodeA = resolve;
          else resolveNodeB = resolve;
        }),
    );
    const decideTr = vi.fn(async (input) => ({
      projectId: input.projectId,
      node: { ...makeNativeNode({ nodeKey: input.nodeKey, status: 'done', lockVersion: 5 }) },
      activatedNextNodeKeys: ['gate_tr5a'],
      decision: input.decision,
      verdict: makeTrackATrVerdict(true, { nodeKey: input.nodeKey }),
      auditLog: makeNativeNode().auditLogs[0],
    }));

    // Mount node A (gate_tr4)
    await act(async () => {
      root.render(
        <TrGatePanel
          projectId="NAT-GRID8711"
          nodeKey="gate_tr4"
          lockVersion={2}
          api={{ evaluateTr, decideTr }}
        />,
      );
    });

    // Switch to node B (gate_tr5) before A resolves
    await act(async () => {
      root.render(
        <TrGatePanel
          projectId="NAT-GRID8711"
          nodeKey="gate_tr5"
          lockVersion={4}
          api={{ evaluateTr, decideTr }}
        />,
      );
    });

    // B resolves first (all green)
    await act(async () => {
      resolveNodeB(makeTrackATrVerdict(true, { nodeKey: 'gate_tr5', nodeName: 'TR5 当前节点' }));
    });
    expect(container.textContent).toContain('可立即发起签核');

    // Now stale A resolves late (blocked) -> MUST be ignored!
    await act(async () => {
      resolveNodeA(makeTrackATrVerdict(false, { nodeKey: 'gate_tr4', nodeName: 'TR4 过期节点' }));
    });

    const approveBtn = container.querySelector('[data-testid="tr-btn-approve"]') as HTMLButtonElement;
    expect(approveBtn.disabled).toBe(false);

    // Rapid double click still submits exactly once for gate_tr5
    await act(async () => {
      approveBtn.click();
      approveBtn.click();
    });
    expect(decideTr).toHaveBeenCalledTimes(1);
    expect(decideTr).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        decision: 'approve',
        expectedLockVersion: 4,
      }),
    );
  });
});

describe('EditableNodeDrawer (P1-4/5/6/8 Races, Gate Bypass Guard, Date Blur, IME, P2-10 Auto-Check)', () => {
  it('blocks setting done on review gate nodes, commits date only on blur, prevents IME/double Enter submit, and enforces auto_plm verdict=pass only', async () => {
    const updateNode = vi.fn(async (input: UpdateWorkflowNodeInput): Promise<UpdateWorkflowNodeResult> => ({
      node: {
        ...makeNativeNode(),
        ...(input.status ? { status: input.status } : {}),
        ...(input.plannedEnd !== undefined ? { plannedEnd: input.plannedEnd } : {}),
        lockVersion: input.expectedLockVersion + 1,
      },
      auditLog: makeNativeNode().auditLogs[0],
    }));

    let resolveComment!: (v: Awaited<ReturnType<typeof createIpdComment>>) => void;
    const createComment = vi.fn(
      () =>
        new Promise<Awaited<ReturnType<typeof createIpdComment>>>((resolve) => {
          resolveComment = resolve;
        }),
    );

    const togglePreReview = vi.fn();

    await act(async () => {
      root.render(
        <EditableNodeDrawer
          open
          node={makeNativeNode()}
          availableArtifacts={SAMPLE_PLM_CANDIDATES}
          api={{ updateNode, createComment, togglePreReview }}
          onClose={vi.fn()}
        />,
      );
    });

    // P1-5: 'done' option MUST be disabled for review gate nodes
    const statusSelect = container.querySelector('[data-testid="drawer-select-status"]') as HTMLButtonElement;
    const doneOption = (await inspectOptions(statusSelect)).find((o) => o.value === 'done');
    expect(doneOption?.disabled).toBe(true);

    // P2-10: auto_plm with verdict='fail' and isChecked=true MUST render unchecked and NOT count as passed
    const autoChk = container.querySelector('[data-testid="drawer-checklist-input-dvt_zero"]') as HTMLInputElement;
    expect(autoChk.disabled).toBe(true);
    expect(autoChk.checked).toBe(false);
    expect(container.querySelector('[data-testid="drawer-checklist-summary"]')?.textContent).toContain('0 / 2');

    // P1-6: Date input does NOT fire updateNode on intermediate change; commits only on blur
    const plannedInput = container.querySelector('[data-testid="drawer-input-planned-end"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(plannedInput, '2026-12-25');
    });
    expect(updateNode).not.toHaveBeenCalled();

    await act(async () => {
      plannedInput.focus();
      plannedInput.blur();
      plannedInput.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(updateNode).toHaveBeenCalledTimes(1);
    expect(updateNode).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        expectedLockVersion: 3,
        plannedEnd: '2026-12-25',
      }),
    );

    // P1-8: IME composition Enter does NOT submit; rapid double Enter submits only once
    const commentInput = container.querySelector('[data-testid="drawer-comment-input"]') as HTMLInputElement;
    await act(async () => {
      setNativeInputValue(commentInput, '@LPDT 确认复测排期');
    });
    const imeEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true });
    Object.defineProperty(imeEvent, 'isComposing', { value: true });
    await act(async () => {
      commentInput.dispatchEvent(imeEvent);
    });
    expect(createComment).not.toHaveBeenCalled();

    await act(async () => {
      commentInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      commentInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(createComment).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveComment({
        comment: {
          id: 'cmt-2',
          projectWorkItemId: 'NAT-GRID8711',
          nodeKey: 'gate_tr5',
          authorUserId: 'usr-1',
          authorRole: 'PDT经理',
          mentionRoles: ['PDT经理'],
          body: '@LPDT 确认复测排期',
          sourceChannel: 'workbench',
          feishuMessageId: null,
          createdAt: '2026-12-10T13:00:00Z',
        },
        auditLog: makeNativeNode().auditLogs[0],
      });
    });
  });

  it('serializes concurrent mutations and ignores stale response after mid-flight node switch', async () => {
    let resolveFirst!: (res: UpdateWorkflowNodeResult) => void;
    const updateNode = vi.fn(
      () =>
        new Promise<UpdateWorkflowNodeResult>((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const nodeA = makeNativeNode({ nodeKey: 'act_a', name: '节点 A', nodeType: 'activity', status: 'in_progress' });
    const nodeB = makeNativeNode({ nodeKey: 'act_b', name: '节点 B', nodeType: 'activity', status: 'not_started', lockVersion: 9 });

    await act(async () => {
      root.render(
        <EditableNodeDrawer open node={nodeA} api={{ updateNode }} onClose={vi.fn()} />,
      );
    });

    // Trigger status change on node A (stays in flight)
    const statusSelect = container.querySelector('[data-testid="drawer-select-status"]') as HTMLButtonElement;
    const roleSelect = container.querySelector('[data-testid="drawer-select-role"]') as HTMLButtonElement;
    await chooseOption(statusSelect, 'pre_review');

    // While write is in flight, role select is disabled so concurrent lock-version mutation is blocked
    expect(roleSelect.disabled).toBe(true);
    expect(updateNode).toHaveBeenCalledTimes(1);

    // Switch drawer to node B mid-flight
    await act(async () => {
      root.render(
        <EditableNodeDrawer open node={nodeB} api={{ updateNode }} onClose={vi.fn()} />,
      );
    });
    expect(container.querySelector('#ipd-drawer-title')?.textContent).toBe('节点 B');

    // Now node A's stale response arrives -> must NOT overwrite node B!
    await act(async () => {
      resolveFirst({
        node: { ...nodeA, status: 'pre_review', lockVersion: 4 },
        auditLog: makeNativeNode().auditLogs[0],
      });
    });

    expect(container.querySelector('#ipd-drawer-title')?.textContent).toBe('节点 B');
    expect((container.querySelector('[data-testid="drawer-select-status"]') as HTMLButtonElement).dataset.value).toBe('not_started');
  });

  it('handles VERSION_CONFLICT 409 with latestNode snapshot and catches onRefreshNode errors', async () => {
    const updateNode = vi.fn(async () => {
      throw new IpdApiError(409, 'VERSION_CONFLICT', '版本冲突，已更新至 v5', {
        currentLockVersion: 5,
        latestNode: { status: 'blocked', lockVersion: 5 },
      });
    });
    const onRefreshNode = vi.fn(async () => {
      throw new Error('网络超时');
    });

    await act(async () => {
      root.render(
        <EditableNodeDrawer
          open
          node={makeNativeNode()}
          api={{ updateNode }}
          onRefreshNode={onRefreshNode}
          onClose={vi.fn()}
        />,
      );
    });

    await chooseOption(
      container.querySelector('[data-testid="drawer-select-role"]') as HTMLButtonElement,
      '硬件工程师',
    );

    expect(container.querySelector('[data-testid="drawer-conflict-banner"]')?.textContent).toContain('v5');

    // Refresh rejection is caught and shown in error banner
    await act(async () => {
      (container.querySelector('[data-testid="drawer-conflict-refresh"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="drawer-error-banner"]')?.textContent).toContain('网络超时');

    // Applying latestNode snapshot recovers inline without refresh
    await act(async () => {
      (container.querySelector('[data-testid="drawer-conflict-apply"]') as HTMLButtonElement).click();
    });
    expect(container.querySelector('[data-testid="drawer-conflict-banner"]')).toBeNull();
    expect(container.textContent).toContain('乐观锁 v5');
  });

  it('syncs nodeLockVersion across togglePreReview -> bindDeliverable -> updateNode and renders tr_reopened audit entries', async () => {
    const baseNode = makeNativeNode({
      lockVersion: 3,
      auditLogs: [
        ...makeNativeNode().auditLogs,
        {
          id: 'aud-reopen',
          projectWorkItemId: 'NAT-GRID8711',
          nodeKey: 'gate_tr5',
          action: 'tr_reopened',
          actorUserId: 'usr-pmo-01',
          actorRole: 'PMO',
          sourceChannel: 'workbench',
          beforeJson: null,
          afterJson: null,
          idempotencyKey: null,
          createdAt: '2026-12-10T11:50:00Z',
        },
      ],
    });
    const onNodeUpdated = vi.fn();
    const togglePreReview = vi.fn(async (input) => ({
      criterion: {
        ...baseNode.criteria[0],
        isChecked: Boolean(input.isChecked),
        verdict: 'pass' as const,
      },
      nodeLockVersion: 4,
      auditLog: baseNode.auditLogs[0],
    }));
    const bindDeliverable = vi.fn(async (input) => ({
      deliverable: {
        id: 'del-step-2',
        projectWorkItemId: input.projectId,
        nodeKey: input.nodeKey,
        deliverableName: input.deliverableName,
        artifactKind: input.artifactKind,
        artifactRefId: input.artifactRefId,
        isRequired: true,
        lastVerifiedStatus: 'pass' as const,
        lastVerifiedAt: '2026-12-10T12:00:00Z',
        boundByUserId: 'usr-me-1',
        boundByRole: '结构工程师',
      },
      progressDone: 2,
      nodeLockVersion: 5,
      auditLog: baseNode.auditLogs[0],
    }));
    const updateNode = vi.fn(async (input: UpdateWorkflowNodeInput): Promise<UpdateWorkflowNodeResult> => ({
      node: {
        ...baseNode,
        ownerRole: input.ownerRole ?? baseNode.ownerRole,
        lockVersion: input.expectedLockVersion + 1,
      },
      auditLog: baseNode.auditLogs[0],
    }));

    await act(async () => {
      root.render(
        <EditableNodeDrawer
          open
          node={baseNode}
          availableArtifacts={SAMPLE_PLM_CANDIDATES}
          api={{ togglePreReview, bindDeliverable, updateNode }}
          onNodeUpdated={onNodeUpdated}
          onClose={vi.fn()}
        />,
      );
    });

    // Verify tr_reopened audit label renders cleanly
    expect(container.querySelector('[data-testid="drawer-audit-feed"]')?.textContent).toContain('重开阶段评审');

    // 1. Toggle manual checklist item -> sends expectedLockVersion: 3, bumps local lockVersion to 4
    const manualChk = container.querySelector('[data-testid="drawer-checklist-input-sap_dedup"]') as HTMLInputElement;
    await act(async () => {
      (manualChk.previousElementSibling as HTMLButtonElement).click();
    });
    expect(togglePreReview).toHaveBeenCalledWith(
      expect.objectContaining({ expectedLockVersion: 3, itemKey: 'sap_dedup', isChecked: true }),
    );
    expect(container.textContent).toContain('乐观锁 v4');
    expect(onNodeUpdated).toHaveBeenLastCalledWith(expect.objectContaining({ lockVersion: 4 }));

    // 2. Bind PLM deliverable -> sends expectedLockVersion: 4, bumps local lockVersion to 5
    const bindSelect = container.querySelector('[data-testid="drawer-bind-plm-select"]') as HTMLButtonElement;
    await chooseOption(bindSelect, 'plm-step-06');
    expect(bindDeliverable).toHaveBeenCalledWith(
      expect.objectContaining({ expectedLockVersion: 4, artifactRefId: 'plm-step-06' }),
    );
    expect(container.textContent).toContain('乐观锁 v5');

    // 3. Edit ownerRole -> sends expectedLockVersion: 5 (no self-inflicted 409!)
    const roleSelect = container.querySelector('[data-testid="drawer-select-role"]') as HTMLButtonElement;
    await chooseOption(roleSelect, '硬件工程师');
    expect(updateNode).toHaveBeenCalledWith(
      expect.objectContaining({ expectedLockVersion: 5, ownerRole: '硬件工程师' }),
    );
    expect(container.textContent).toContain('乐观锁 v6');
  });

  it('enforces strict read-only mode when source === meegle', async () => {
    const updateNode = vi.fn();
    await act(async () => {
      root.render(
        <EditableNodeDrawer
          open
          node={makeNativeNode({ source: 'meegle' })}
          availableArtifacts={SAMPLE_PLM_CANDIDATES}
          api={{ updateNode }}
          onClose={vi.fn()}
        />,
      );
    });

    expect(container.querySelector('[data-testid="drawer-readonly-banner"]')?.textContent).toContain('飞书只读同步');
    expect((container.querySelector('[data-testid="drawer-select-status"]') as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector('[data-testid="drawer-bind-plm-select"]')).toBeNull();
    expect(container.querySelector('[data-testid="drawer-comment-input"]')).toBeNull();
    expect(updateNode).not.toHaveBeenCalled();
  });
});

describe('FeishuCardDrawer (P1-7 No Fake 5/5, TR Blocker Lock, Top-Most Escape Stack)', () => {
  it('shows 未核验 when trVerdict omitted, disables tr_review push with blockers, allows when green, and closes top-most only on Escape', async () => {
    const sendFeishuCard = vi.fn(async (input) => ({
      sent: true,
      messageId: 'om_card_99',
      cardKind: input.cardKind,
      sentAt: '2026-12-10T14:20:00Z',
    }));
    const onCloseNode = vi.fn();
    const onCloseFeishu = vi.fn();

    // 1. Omitted trVerdict -> displays 未核验, blocks TR push
    await act(async () => {
      root.render(
        <FeishuCardDrawer
          open
          projectId="NAT-GRID8711"
          projectName="GRID8711 Pro"
          nodeKey="gate_tr5"
          nodeName="DVT 研发交付评审"
          ownerRole="PMO"
          source="native"
          lockVersion={4}
          api={{ sendFeishuCard }}
          onClose={onCloseFeishu}
        />,
      );
    });
    expect(container.querySelector('[data-testid="feishu-plm-status"]')?.textContent).toBe('未核验');
    expect((container.querySelector('[data-testid="feishu-btn-send"]') as HTMLButtonElement).disabled).toBe(true);

    // 2. Blocked trVerdict OR mismatched nodeKey trVerdict -> disables TR push
    await act(async () => {
      root.render(
        <FeishuCardDrawer
          open
          projectId="NAT-GRID8711"
          projectName="GRID8711 Pro"
          nodeKey="gate_tr5"
          nodeName="DVT 研发交付评审"
          ownerRole="PMO"
          source="native"
          lockVersion={4}
          trVerdict={makeTrackATrVerdict(true, { nodeKey: 'gate_tr4' })}
          api={{ sendFeishuCard }}
          onClose={onCloseFeishu}
        />,
      );
    });
    expect(container.querySelector('[data-testid="feishu-plm-status"]')?.textContent).toBe('未核验');
    expect((container.querySelector('[data-testid="feishu-btn-send"]') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      root.render(
        <FeishuCardDrawer
          open
          projectId="NAT-GRID8711"
          projectName="GRID8711 Pro"
          nodeKey="gate_tr5"
          nodeName="DVT 研发交付评审"
          ownerRole="PMO"
          source="native"
          lockVersion={4}
          trVerdict={makeTrackATrVerdict(false)}
          api={{ sendFeishuCard }}
          onClose={onCloseFeishu}
        />,
      );
    });
    expect((container.querySelector('[data-testid="feishu-btn-send"]') as HTMLButtonElement).disabled).toBe(true);
    expect(container.querySelector('[data-testid="feishu-tr-blocked-hint"]')).not.toBeNull();

    // 3. Green trVerdict + stacked over EditableNodeDrawer -> enables TR push & Escape closes only top-most drawer
    await act(async () => {
      root.render(
        <div>
          <EditableNodeDrawer open node={makeNativeNode()} onClose={onCloseNode} />
          <FeishuCardDrawer
            open
            projectId="NAT-GRID8711"
            projectName="GRID8711 Pro"
            nodeKey="gate_tr5"
            nodeName="DVT 研发交付评审"
            ownerRole="PMO"
            source="native"
            lockVersion={4}
            trVerdict={makeTrackATrVerdict(true)}
            api={{ sendFeishuCard }}
            onClose={onCloseFeishu}
          />
        </div>,
      );
    });

    const sendBtn = container.querySelector('[data-testid="feishu-btn-send"]') as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(false);
    await act(async () => {
      sendBtn.click();
    });
    expect(sendFeishuCard).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'NAT-GRID8711',
        nodeKey: 'gate_tr5',
        cardKind: 'tr_review',
        expectedLockVersion: 4,
      }),
    );
    // Pending dispatch is displayed separately, never forged into server audit list
    expect(container.querySelector('[data-testid="feishu-pending-dispatches"]')?.textContent).toContain('om_card_99');

    // Escape closes ONLY FeishuCardDrawer (top-most), NOT EditableNodeDrawer!
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onCloseFeishu).toHaveBeenCalledTimes(1);
    expect(onCloseNode).not.toHaveBeenCalled();
  });
});

describe('ipdEngineApi (P1-1/2/3 Auto useAPIClient Sync, X-Authenticator, Strict decideIpdTr, actualLockVersion & verdict.blockers)', () => {
  it('automatically syncs NocoBase useAPIClient() via useNocoBaseIpdAuth even when apiClient prop is omitted', async () => {
    const mockRequest = vi.fn(async () => ({
      status: 200,
      data: { data: { templates: [...DEFAULT_IPD_TEMPLATES] } },
    }));
    const mockApiClient = { request: mockRequest };
    (
      globalThis as unknown as {
        NocoBaseClient?: { useAPIClient: () => typeof mockApiClient };
      }
    ).NocoBaseClient = {
      useAPIClient: () => mockApiClient,
    };

    // Mount WITHOUT passing apiClient prop!
    await act(async () => {
      root.render(<CreateProjectWizard open onClose={vi.fn()} />);
    });

    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'plmWorkbench:ipdTemplates',
        method: 'get',
      }),
    );
  });

  it('routes through setIpdApiClient when injected', async () => {
    const mockRequest = vi.fn(async () => ({
      status: 200,
      data: { data: { templates: [] } },
    }));
    setIpdApiClient({ request: mockRequest } as unknown as Parameters<typeof setIpdApiClient>[0]);

    const res = await fetchIpdTemplates();
    expect(res.templates).toEqual([]);
    expect(mockRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'plmWorkbench:ipdTemplates',
        method: 'get',
      }),
    );
  });

  it('sends Authorization, X-Authenticator, X-Role, X-Locale in fetch fallback and parses VERSION_CONFLICT 409', async () => {
    window.localStorage.setItem('NOCOBASE_TOKEN', 'mock-token-123');
    window.localStorage.setItem('NOCOBASE_AUTH', 'feishu_oidc');
    window.localStorage.setItem('NOCOBASE_ROLE', 'rd_admin');
    window.localStorage.setItem('NOCOBASE_LOCALE', 'zh-CN');

    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url.includes('ipdNodeUpdate')) {
        return new Response(
          JSON.stringify({
            code: 'VERSION_CONFLICT',
            message: '版本冲突',
            details: { actualLockVersion: 7 },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('ipdTrDecide') && url.includes('nodeKey=gate_blocked')) {
        return new Response(
          JSON.stringify({
            code: 'TR_GATE_BLOCKED',
            message: '存在阻断项',
            details: { verdict: makeTrackATrVerdict(false) },
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ data: { ok: true, templates: [] } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    await fetchIpdTemplates();
    await createIpdProject({
      name: 'Demo',
      lineName: '工业监视器产线',
      grade: 'S',
      templateKey: 'pdp_demo_v1',
    });
    await bindIpdDeliverable({
      projectId: 'NAT-1',
      nodeKey: 'gate_tr5',
      deliverableName: 'EBOM v2.4',
      artifactKind: 'ebom_baseline',
      artifactRefId: 'ebom-1',
    });
    await toggleIpdPreReview({
      projectId: 'NAT-1',
      nodeKey: 'gate_tr5',
      itemKey: 'sap_dedup',
      isChecked: true,
    });
    await createIpdComment({
      projectId: 'NAT-1',
      nodeKey: 'gate_tr5',
      body: 'ok',
    });
    await evaluateIpdTr({ projectId: 'NAT-1', nodeKey: 'gate_tr5' });
    await decideIpdTr({
      projectId: 'NAT-1',
      nodeKey: 'gate_tr5',
      decision: 'approve',
      expectedLockVersion: 1,
    });
    await sendIpdFeishuCard({
      projectId: 'NAT-1',
      nodeKey: 'gate_tr5',
      cardKind: 'tr_review',
      expectedLockVersion: 1,
    });

    await expect(
      updateIpdNode({
        projectId: 'NAT-1',
        nodeKey: 'gate_tr5',
        expectedLockVersion: 1,
        status: 'in_progress',
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'VERSION_CONFLICT',
      conflict: { currentLockVersion: 7 },
    });

    await expect(
      decideIpdTr({
        projectId: 'NAT-1',
        nodeKey: 'gate_blocked',
        decision: 'approve',
        expectedLockVersion: 2,
      }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'TR_GATE_BLOCKED',
      conflict: {
        blockers: expect.arrayContaining([
          expect.objectContaining({ code: 'PLM_DVT_CRITICAL_OPEN' }),
        ]),
        vetoFailures: expect.arrayContaining([
          expect.objectContaining({ isVeto: true }),
        ]),
      },
    });

    // Verify decideIpdTr passes projectId/nodeKey in query params and strips them from strict JSON body
    const decideCall = fetchMock.mock.calls.find(([u]) =>
      String(u).includes('ipdTrDecide?projectId=NAT-1&nodeKey=gate_tr5'),
    );
    expect(decideCall).toBeDefined();
    const decideBody = JSON.parse(String((decideCall?.[1] as RequestInit).body));
    expect(decideBody).toEqual({ decision: 'approve', expectedLockVersion: 1 });
    expect('projectId' in decideBody).toBe(false);
    expect('nodeKey' in decideBody).toBe(false);

    const headers = (fetchMock.mock.calls[0][1] as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer mock-token-123');
    expect(headers['X-Authenticator']).toBe('feishu_oidc');
    expect(headers['X-Role']).toBe('rd_admin');
    expect(headers['X-Locale']).toBe('zh-CN');
  });
});

describe('Visual & Engineering Red Lines for src/client/ipd/*', () => {
  it('contains zero colored border-left stripes, zero forbidden gate term, zero antd imports, and keeps every .tsx under 600 lines', async () => {
    const ipdDir = path.resolve(__dirname, '../src/client/ipd');
    const files = fs
      .readdirSync(ipdDir)
      .filter((f) => f.endsWith('.ts') || f.endsWith('.tsx'));
    expect(files.length).toBeGreaterThanOrEqual(8);

    for (const file of files) {
      const content = fs.readFileSync(path.join(ipdDir, file), 'utf8');
      expect(content.includes(FORBIDDEN_GATE_TERM)).toBe(false);
      expect(/from\s+['"]antd(?:\/|['"])/.test(content)).toBe(false);
      expect(/border-left\s*:/i.test(content)).toBe(false);
      expect(/\bborderLeft\s*:/i.test(content)).toBe(false);
      if (file.endsWith('.tsx')) {
        const lineCount = content.split(/\r?\n/).length;
        expect(lineCount).toBeLessThan(600);
      }
    }

    await act(async () => {
      root.render(
        <div>
          <CreateProjectWizard open templates={[...DEFAULT_IPD_TEMPLATES]} onClose={vi.fn()} />
          <EditableNodeDrawer
            open
            node={makeNativeNode()}
            availableArtifacts={SAMPLE_PLM_CANDIDATES}
            onClose={vi.fn()}
          />
          <TrGatePanel
            projectId="NAT-GRID8711"
            nodeKey="gate_tr5"
            verdict={makeTrackATrVerdict(false)}
          />
          <FeishuCardDrawer
            open
            projectId="NAT-GRID8711"
            projectName="GRID8711 Pro 工业监视器"
            nodeKey="gate_tr5"
            nodeName="DVT 研发交付评审"
            ownerRole="PMO"
            source="native"
            lockVersion={4}
            trVerdict={makeTrackATrVerdict(false)}
            onClose={vi.fn()}
          />
        </div>,
      );
    });

    expect((container.textContent ?? '').includes(FORBIDDEN_GATE_TERM)).toBe(false);
    const allElements = Array.from(container.querySelectorAll<HTMLElement>('*'));
    for (const el of allElements) {
      expect(el.style.borderLeft).toBe('');
      expect(el.style.borderLeftWidth).toBe('');
    }
  });
});
