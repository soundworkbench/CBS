// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { searchPlmEmployeeDirectory } from '../src/client/plm/plmApi';
import { AccessControlProvider } from '../src/client/access-control/AccessControlContext';
import { computeWorkbenchCapabilities } from '../src/shared/access-control';
import { chooseOption } from './rd-select';
import type { PlmEcr } from '../src/shared/plm/index';
import { SAMPLE_ECR } from './ecr-sample';

vi.mock('../src/client/plm/plmApi.js', () => ({
  PlmApiError: class PlmApiError extends Error {
    status = 400;
    code = 'ERR';
  },
  fetchPlmParts: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  fetchPlmWhereUsed: vi.fn().mockResolvedValue({ topLevelProducts: [], bomRefs: [], usedInProducts: [] }),
  searchPlmEmployeeDirectory: vi.fn().mockResolvedValue({
    items: [
      { userId: 'u_dqe', name: '李质量', source: 'directory' },
      { userId: 'u_dqe_2', name: '李质量', source: 'directory' },
      { userId: null, memberKey: 'a'.repeat(64), name: '周检验', departmentName: '品控部' },
      { userId: 'u_pm', name: '王产品', source: 'directory' },
      { userId: 'u_pjm', name: '赵项目', source: 'directory' },
    ],
    total: 5,
  }),
  fetchPlmEcrNotifyPreview: vi.fn().mockResolvedValue({
    ok: true,
    ecrNo: 'ECR-2026-0008',
    status: 'approved_pending_notify',
    notifyStatus: 'unnotified',
    autoNotifyEnabled: false,
    isHistoricalImport: false,
    safetyNotice: '自动发信开关默认关闭（RD_ECN_AUTO_NOTIFY_ENABLED=false），仅预演与标记已通知。',
    deepLink: '/rd/plm/ecn?subTab=ecr&ecrNo=ECR-2026-0008',
    departmentMappings: [
      {
        department: '研发部',
        groupName: '研发工程变更通告群',
        channelTag: 'ecn-notify-rd',
        deliveryMode: 'dry_run',
      },
    ],
    feishuCard: {
      template: 'purple',
      title: '[设计变更通告] ECR-2026-0008 · 电源模块升级',
      subtitle: '《设计变更评审单 (JL-QA-005 V1.5)》',
      fields: [{ label: '变更编号', value: 'ECR-2026-0008' }],
      deepLink: '/rd/plm/ecn?subTab=ecr&ecrNo=ECR-2026-0008',
      buttonText: '查看单条变更评审详情',
    },
  }),
}));

import {
  PlmEcrBoard,
  PlmEcrDetailContent,
  PlmEcrNotifyPreviewDrawer,
  PlmNewEcrFormContent,
} from '../src/client/plm/PlmEcrBoard';

afterEach(() => {
  cleanup();
});

describe('JL-QA-005 V1.5 ECR Frontend Components', () => {
  const profile = {
    userId: 'u_init', displayName: '测试工程师', roles: ['rd_member'],
    ...computeWorkbenchCapabilities(['rd_member'], { rolesVerifiedFromDb: true }),
  };

  it('prefills the signed-in name and lets a typed or suggested name replace it', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { container, getByLabelText } = render(
      <AccessControlProvider initialProfile={profile}>
        <PlmNewEcrFormContent parts={[{ sap: 'DEMO' } as any]} onSubmit={onSubmit} onCancel={vi.fn()} />
      </AccessControlProvider>,
    );
    const input = getByLabelText('申请人') as HTMLInputElement;
    expect(input.value).toBe(profile.displayName);
    fireEvent.change(container.querySelector('#plmNewEcrTitle')!, { target: { value: '代申请测试' } });
    const save = container.querySelector('[data-plm-save-ecr-draft]')!;
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ applicantName: profile.displayName }));
    fireEvent.change(input, { target: { value: '  申请甲  ' } });
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ applicantName: '申请甲' }));
    fireEvent.change(input, { target: { value: '王' } });
    await waitFor(() => expect(input.list?.querySelector('option[value="王产品"]')).toBeTruthy());
    fireEvent.change(input, { target: { value: '王产品' } });
    fireEvent.click(save);
    expect(onSubmit).toHaveBeenLastCalledWith(expect.objectContaining({ applicantName: '王产品' }));
    expect(onSubmit.mock.calls.at(-1)![0]).not.toHaveProperty('applicantUserId');
  });

  it('shows the stored applicant in list and detail and saves edits to the same draft', async () => {
    const ecr = { ...SAMPLE_ECR, applicant: '申请乙' };
    const onTransition = vi.fn().mockResolvedValue(undefined);
    const { container, rerender, getByLabelText, getByText } = render(
      <AccessControlProvider initialProfile={profile}>
        <PlmEcrBoard ecrs={[ecr]} searchQuery="" selectedEcrNo={null} onSelectEcr={vi.fn()} onOpenNewEcr={vi.fn()} />
        <PlmEcrDetailContent ecr={ecr} onTransition={onTransition} />
      </AccessControlProvider>,
    );
    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-ecr-board] [role="row"][row-id]')?.textContent).toContain('申请人：申请乙');
      },
      { timeout: 10000 },
    );
    expect(container.querySelector('[data-plm-jl-qa-005-sheet]')?.textContent).toContain('申请人：申请乙');
    expect(container.querySelector('input[list]')).toBeNull();
    const draft = { ...ecr, status: 'draft' as const };
    rerender(
      <AccessControlProvider initialProfile={profile}>
        <PlmEcrDetailContent ecr={draft} onTransition={onTransition} />
      </AccessControlProvider>,
    );
    const input = getByLabelText('申请人') as HTMLInputElement;
    expect(input.value).toBe('申请乙');
    fireEvent.change(input, { target: { value: '申请丙' } });
    fireEvent.click(getByText('保存申请人'));
    expect(onTransition).toHaveBeenCalledWith(draft, 'update_applicant',
      expect.objectContaining({ applicantName: '申请丙', expectedApplicant: '申请乙' }));
  });

  it('renders PlmEcrBoard with 3 top tabs (<=5 chars), zero native <select>, progress bar and actions', async () => {
    const onSelectEcr = vi.fn();
    const onOpenNewEcr = vi.fn();
    const onOpenNotifyPreview = vi.fn();

    const { container } = render(
      <PlmEcrBoard
        ecrs={[SAMPLE_ECR]}
        searchQuery=""
        selectedEcrNo={null}
        autoNotifyEnabled={false}
        onSelectEcr={onSelectEcr}
        onOpenNewEcr={onOpenNewEcr}
        onOpenNotifyPreview={onOpenNotifyPreview}
      />,
    );

    const tabs = Array.from(
      container.querySelectorAll('[data-slot="saved-views-bar"] .sw-rc-view-strip button'),
    ).map((el) => el.textContent?.replace(/\d+$/, '').trim());
    expect(tabs).toEqual(['变更申请', '变更审批', '变更通知']);
    for (const label of tabs) {
      expect(label!.length).toBeLessThanOrEqual(5);
    }

    // Zero bare <select>
    expect(container.querySelectorAll('select:not([aria-hidden="true"])').length).toBe(0);
    expect(container.querySelector('[data-plm-auto-notify-badge]')?.textContent).toContain('自动发信：已关闭');

    await waitFor(
      () => {
        expect(container.querySelector('[data-plm-ecr-open-detail="ECR-2026-0008"]')).not.toBeNull();
      },
      { timeout: 10000 },
    );

    fireEvent.click(container.querySelector('[data-plm-ecr-open-detail="ECR-2026-0008"]')!);
    expect(onSelectEcr).toHaveBeenCalledWith(SAMPLE_ECR);

    fireEvent.click(container.querySelector('[data-plm-ecr-open-notify="ECR-2026-0008"]')!);
    expect(onOpenNotifyPreview).toHaveBeenCalledWith(SAMPLE_ECR);

    // Switch to read-only StageKanbanBoard view and click card to open detail drawer
    const boardModeBtn = container.querySelector<HTMLButtonElement>(
      '[data-slot="collection-view"] [role="radiogroup"] button[aria-checked="false"]',
    )!;
    expect(boardModeBtn).not.toBeNull();
    fireEvent.click(boardModeBtn);
    const kanban = container.querySelector('[data-slot="stage-kanban-board"]') as HTMLElement;
    expect(kanban).not.toBeNull();
    expect(kanban.getAttribute('data-readonly')).toBe('true');
    const reviewCol = kanban.querySelector('[data-column-id="in_review"]') as HTMLElement;
    expect(reviewCol).not.toBeNull();
    const card = reviewCol.querySelector('[data-slot="record-card"]') as HTMLElement;
    expect(card).not.toBeNull();
    fireEvent.click(card);
    expect(onSelectEcr).toHaveBeenCalledTimes(2);
    expect(onSelectEcr).toHaveBeenLastCalledWith(SAMPLE_ECR);
  });

  it('shows both original numbers and opens the matching archive by model text in the description', async () => {
    const onSelectEcr = vi.fn();
    const entries = ['26000001', '26000001-H2'].map((ecrNo, i): PlmEcr => ({
      ...SAMPLE_ECR, id: i + 1, ecrNo, originalEcrNo: '26000001', isHistoricalImport: true,
      status: 'notified_archived', productModel: null, beforeChangeDesc: '变更前型号 DEMO-' + i,
    }));
    const board = (searchQuery: string) => (
      <PlmEcrBoard ecrs={entries} searchQuery={searchQuery} onSearchChange={vi.fn()}
        selectedEcrNo={null} onSelectEcr={onSelectEcr} onOpenNewEcr={vi.fn()} />
    );
    const { container, getAllByText, rerender } = render(board('26000001'));
    await waitFor(
      () => {
        expect(getAllByText('26000001')).toHaveLength(2);
      },
      { timeout: 10000 },
    );
    rerender(board('demo-1'));
    await waitFor(() => {
      expect(container.querySelectorAll('[data-plm-ecr-board] [data-record-id]')).toHaveLength(1);
    });
    fireEvent.click(container.querySelector('[data-plm-ecr-open-detail="26000001-H2"]')!);
    expect(onSelectEcr).toHaveBeenCalledWith(entries[1]);
  });

  it('renders PlmNewEcrFormContent with locked DQE and auto-locks PM + PjM when involvesCertification is checked', () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <PlmNewEcrFormContent parts={[]} onSubmit={onSubmit} onCancel={() => {}} />,
    );

    expect(container.querySelectorAll('select:not([aria-hidden="true"])').length).toBe(0);
    expect(container.querySelector('[data-plm-draft-node-role="dqe"]')).not.toBeNull();
    expect(container.querySelector('[data-plm-draft-node-role="product_manager"]')).toBeNull();
    for (const dept of ['质量工程', '采购计划', '生产中心', '销售', '声像噪声产品线', '数采产品线', '电声产品线']) {
      expect(container.textContent).toContain(dept);
    }

    const certCheckbox = container.querySelector('[data-plm-cert-switch] button[role="checkbox"]')!;
    fireEvent.click(certCheckbox);

    expect(container.querySelector('[data-plm-draft-node-role="product_manager"]')).not.toBeNull();
    expect(container.querySelector('[data-plm-draft-node-role="project_manager"]')).not.toBeNull();
  });

  it('renders PlmEcrDetailContent with countersignature progress, quick signoff and JL-QA-005 V1.5 sheet', async () => {
    const onSignoffNode = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <AccessControlProvider initialProfile={{ ...profile, userId: 'u_dqe' }}>
        <PlmEcrDetailContent
          ecr={SAMPLE_ECR}
          onTransition={vi.fn().mockResolvedValue(undefined)}
          onSignoffNode={onSignoffNode}
        />
      </AccessControlProvider>,
    );

    expect(container.querySelector('[data-plm-ecr-signoff-progress]')).not.toBeNull();
    expect(container.querySelector('[data-plm-jl-qa-005-sheet]')?.textContent).toContain('JL-QA-005 V1.5');

    fireEvent.click(container.querySelector('[data-plm-signoff-approve]')!);
    await waitFor(() => {
      expect(onSignoffNode).toHaveBeenCalledWith(SAMPLE_ECR, 'n_dqe', 'approved', undefined);
    });
  });

  it('renders PlmEcrNotifyPreviewDrawer with governance notice and Feishu card preview', async () => {
    const onDispatch = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <PlmEcrNotifyPreviewDrawer
        ecr={{ ...SAMPLE_ECR, status: 'approved_pending_notify' }}
        onDispatch={onDispatch}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-plm-feishu-card-preview]')).not.toBeNull();
    });
    expect(container.querySelector('[data-plm-notify-governance]')?.textContent).toContain('自动发信已关闭');
    expect(container.querySelectorAll('.cs-dot').length).toBe(0);

    const drawerRoot = container.querySelector('[data-plm-ecr-notify-drawer]') as HTMLElement;
    expect(drawerRoot.className).toContain('max-w-[640px]');
    expect(drawerRoot.className).toContain('overflow-x-hidden');

    const footer = container.querySelector('[data-plm-feishu-card-footer]') as HTMLElement;
    expect(footer.style.flexDirection).toBe('column');
    const actionBadge = footer.querySelector('.cs-badge--info') as HTMLElement;
    expect(actionBadge.textContent).toBe('查看单条变更评审详情');
    expect(actionBadge.className).toContain('shrink-0');
    expect(actionBadge.className).toContain('whitespace-nowrap');
  });

  it('enforces single-row compact toolbar, zero status dots, 640px drawer width and non-overflowing signoff badge', () => {
    const { container: boardContainer } = render(
      <PlmEcrBoard
        ecrs={[SAMPLE_ECR]}
        searchQuery=""
        selectedEcrNo={null}
        autoNotifyEnabled={false}
        onSelectEcr={vi.fn()}
        onOpenNewEcr={vi.fn()}
        onOpenNotifyPreview={vi.fn()}
      />,
    );

    expect(boardContainer.querySelectorAll('.cs-dot').length).toBe(0);
    const collectionView = boardContainer.querySelector('[data-slot="collection-view"]') as HTMLElement;
    expect(collectionView).not.toBeNull();
    const toolbar = collectionView.querySelector('.sw-cv-toolbar') as HTMLElement;
    expect(toolbar).not.toBeNull();
    const searchInput = toolbar.querySelector('input[type="search"]') as HTMLElement;
    expect(searchInput).not.toBeNull();
    expect(searchInput.getAttribute('aria-label')).toBe('搜索变更申请');
    const filterTriggers = Array.from(toolbar.querySelectorAll<HTMLElement>('[data-filter]'));
    expect(filterTriggers).toHaveLength(3);

    const { container: detailContainer } = render(
      <PlmEcrDetailContent
        ecr={SAMPLE_ECR}
        onTransition={vi.fn().mockResolvedValue(undefined)}
        onSignoffNode={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(detailContainer.querySelectorAll('.cs-dot').length).toBe(0);
    const detailRoot = detailContainer.querySelector('[data-plm-ecr-detail]') as HTMLElement;
    expect(detailRoot.className).toContain('max-w-[640px]');
    expect(detailRoot.className).toContain('overflow-x-hidden');
    const nodeCard = detailContainer.querySelector('[data-plm-review-node="n_dqe"]') as HTMLElement;
    const nodeHeader = nodeCard.firstElementChild as HTMLElement;
    expect(nodeHeader.className).toContain('flex');
    expect(nodeHeader.className).toContain('items-start');
    expect(nodeHeader.className).toContain('justify-between');
    expect(nodeHeader.className).toContain('gap-3');
    const leftBlock = nodeHeader.firstElementChild as HTMLElement;
    expect(leftBlock.className).toContain('min-w-0');
    expect(leftBlock.className).toContain('flex-1');
    const statusBadge = nodeHeader.lastElementChild as HTMLElement;
    expect(statusBadge.textContent).toBe('待复核');
    expect(statusBadge.className).toContain('shrink-0');
    expect(statusBadge.className).toContain('whitespace-nowrap');

    const { container: formContainer } = render(
      <PlmNewEcrFormContent parts={[]} onSubmit={vi.fn().mockResolvedValue(undefined)} onCancel={vi.fn()} />,
    );
    const formRoot = formContainer.querySelector('[data-plm-new-ecr-form]') as HTMLElement;
    expect(formRoot.className).toContain('max-w-[640px]');
    expect(formRoot.className).toContain('overflow-x-hidden');
  });

  it('searches by department, retains independent role selections and submits an unlinked member', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { container, getByLabelText } = render(
      <PlmNewEcrFormContent parts={[{ sap: '5021000088' } as any]} onSubmit={onSubmit} onCancel={vi.fn()} />,
    );
    fireEvent.change(container.querySelector('#plmNewEcrTitle')!, { target: { value: '目录会签' } });
    fireEvent.change(getByLabelText('搜索质量人员 (DQE)确认人'), { target: { value: '品控' } });
    await waitFor(() => expect(searchPlmEmployeeDirectory).toHaveBeenCalledWith('品控', 50));
    const trigger = getByLabelText('选择质量人员 (DQE)确认人');
    await chooseOption(trigger, 'member:' + 'a'.repeat(64));
    expect(trigger.textContent).toContain('周检验 · 品控部');
    fireEvent.change(getByLabelText('搜索新增确认人'), { target: { value: '王' } });
    await waitFor(() => expect(searchPlmEmployeeDirectory).toHaveBeenCalledWith('王', 50));
    await chooseOption(getByLabelText('选择新增确认人'), 'u_pm');
    fireEvent.click(container.querySelector('[data-plm-submit-ecr]')!);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const nodes = onSubmit.mock.calls[0][0].reviewNodes;
    expect(nodes).toEqual([expect.objectContaining({
      role: 'dqe', assigneeName: '周检验', assigneeMemberKey: 'a'.repeat(64), assigneeUserId: null,
    })]);
    expect(nodes[0]).not.toHaveProperty('selection');
  });

  it('binds reviewer assigneeUserId from directory selection and disambiguates duplicate names', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <PlmNewEcrFormContent
        parts={[{ sap: '5021000088', name: '测试料号' } as any]}
        onSubmit={onSubmit}
        onCancel={vi.fn()}
      />,
    );

    const titleInput = container.querySelector('#plmNewEcrTitle') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '绑定账号防代签测试变更单' } });

    // Submitting without choosing a bound DQE user must be blocked client-side
    fireEvent.click(container.querySelector('[data-plm-submit-ecr]')!);
    expect(onSubmit).not.toHaveBeenCalled();

    // Wait for employee directory to load (200ms debounce)
    const dqeRow = container.querySelector('[data-plm-draft-node-role="dqe"]') as HTMLElement;
    const dqeTrigger = dqeRow.querySelector('[role="combobox"]') as HTMLElement;
    await waitFor(
      async () => {
        await chooseOption(dqeTrigger, 'u_dqe_2');
      },
      { timeout: 2000 },
    );

    fireEvent.click(container.querySelector('[data-plm-submit-ecr]')!);
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledTimes(1);
    });
    const submittedPayload = onSubmit.mock.calls[0]![0];
    expect(submittedPayload.reviewNodes).toEqual([
      expect.objectContaining({
        role: 'dqe',
        assigneeName: '李质量',
        assigneeUserId: 'u_dqe_2',
      }),
    ]);
  });

  it('allows reopening a saved ECR draft to edit all fields, save draft again, or submit to review (#215)', async () => {
    const draftEcr: PlmEcr = {
      ...SAMPLE_ECR,
      ecrNo: 'ECR-2026-0099',
      status: 'draft',
      title: '草稿初始标题',
      projectName: '旧项目名',
      productModel: 'SW-OLD',
      beforeChangeDesc: '旧描述',
      afterChangePlan: '旧方案',
      involvesCertification: false,
      reviewNodes: [
        {
          nodeId: 'node_dqe_1',
          role: 'dqe',
          roleLabel: '质量人员 (DQE)',
          assigneeName: '',
          assigneeUserId: null,
          required: true,
          lockedReason: '质量人员 (DQE) 强制必复核',
          status: 'pending',
        },
      ],
    };

    // 1. Board shows 编辑草稿 button for draft rows
    const onSelectEcr = vi.fn();
    const { container: boardContainer } = render(
      <PlmEcrBoard
        ecrs={[draftEcr]}
        searchQuery=""
        selectedEcrNo={null}
        canWrite={true}
        onSelectEcr={onSelectEcr}
        onOpenNewEcr={vi.fn()}
      />,
    );
    const openBtn = boardContainer.querySelector('[data-plm-ecr-open-detail="ECR-2026-0099"]')!;
    expect(openBtn.textContent).toBe('编辑草稿');
    fireEvent.click(openBtn);
    expect(onSelectEcr).toHaveBeenCalledWith(draftEcr);

    // 2. Opening draft in PlmEcrDetailContent with onUpdateDraft renders full editable form pre-populated
    const onUpdateDraft = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <PlmEcrDetailContent
        ecr={draftEcr}
        onTransition={vi.fn().mockResolvedValue(undefined)}
        onUpdateDraft={onUpdateDraft}
        onCancel={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-plm-ecr-draft-editor="ECR-2026-0099"]')).not.toBeNull();
    const titleInput = container.querySelector('#plmNewEcrTitle') as HTMLInputElement;
    const projectInput = container.querySelector('#plmEcrProjectName') as HTMLInputElement;
    const modelInput = container.querySelector('#plmEcrProductModel') as HTMLInputElement;
    const beforeInput = container.querySelector('#plmEcrBeforeDesc') as HTMLTextAreaElement;
    const afterInput = container.querySelector('#plmEcrAfterPlan') as HTMLTextAreaElement;

    expect(titleInput.value).toBe('草稿初始标题');
    expect(projectInput.value).toBe('旧项目名');
    expect(modelInput.value).toBe('SW-OLD');
    expect(beforeInput.value).toBe('旧描述');
    expect(afterInput.value).toBe('旧方案');

    // Edit fields and save draft again
    fireEvent.change(titleInput, { target: { value: '草稿更新后标题' } });
    fireEvent.change(projectInput, { target: { value: '新项目名' } });
    fireEvent.change(modelInput, { target: { value: 'SW-NEW' } });
    fireEvent.change(beforeInput, { target: { value: '更新后的变更前描述' } });
    fireEvent.change(afterInput, { target: { value: '更新后的变更后方案' } });

    fireEvent.click(container.querySelector('[data-plm-save-ecr-draft]')!);
    await waitFor(() => {
      expect(onUpdateDraft).toHaveBeenCalledTimes(1);
    });
    expect(onUpdateDraft.mock.calls[0]![0]).toBe(draftEcr);
    expect(onUpdateDraft.mock.calls[0]![1]).toMatchObject({
      title: '草稿更新后标题',
      projectName: '新项目名',
      productModel: 'SW-NEW',
      beforeChangeDesc: '更新后的变更前描述',
      afterChangePlan: '更新后的变更后方案',
      submitImmediately: false,
    });

    // Select bound DQE reviewer and click 提交并发起会签
    const submitBtn = container.querySelector('[data-plm-submit-ecr]')!;
    expect(submitBtn.textContent).toBe('提交并发起会签');

    const dqeRow = container.querySelector('[data-plm-draft-node-role="dqe"]') as HTMLElement;
    const dqeTrigger = dqeRow.querySelector('[role="combobox"]') as HTMLElement;
    await waitFor(
      async () => {
        await chooseOption(dqeTrigger, 'u_dqe');
      },
      { timeout: 2000 },
    );

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(onUpdateDraft).toHaveBeenCalledTimes(2);
    });
    expect(onUpdateDraft.mock.calls[1]![1]).toMatchObject({
      title: '草稿更新后标题',
      submitImmediately: true,
      reviewNodes: [
        expect.objectContaining({
          role: 'dqe',
          assigneeName: '李质量',
          assigneeUserId: 'u_dqe',
        }),
      ],
    });
  });
});
