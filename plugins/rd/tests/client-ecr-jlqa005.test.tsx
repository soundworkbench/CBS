// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { PlmEcr } from '../src/shared/plm/index';

vi.mock('../src/client/plm/plmApi.js', () => ({
  PlmApiError: class PlmApiError extends Error {
    status = 400;
    code = 'ERR';
  },
  fetchPlmParts: vi.fn().mockResolvedValue({ items: [], total: 0 }),
  fetchPlmWhereUsed: vi.fn().mockResolvedValue({ topLevelProducts: [], bomRefs: [], usedInProducts: [] }),
  searchPlmEmployeeDirectory: vi.fn().mockResolvedValue({
    items: [
      { name: '李质量', source: 'directory' },
      { name: '王产品', source: 'directory' },
      { name: '赵项目', source: 'directory' },
    ],
    total: 3,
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

const SAMPLE_ECR: PlmEcr = {
  id: 1,
  ecrNo: 'ECR-2026-0008',
  title: '电源模块升级',
  reasonType: '品质整改',
  targetMaterials: ['5021000088'],
  affectedProducts: [],
  safetyImpactFlag: true,
  moldCostEst: 0,
  obsoleteStockEst: 0,
  cycleDaysEst: 10,
  status: 'in_review',
  convertedEcnNo: null,
  applicant: '张工',
  applicantUserId: 'u_init',
  evaluator: null,
  evaluatorUserId: null,
  evalNote: null,
  applyDate: '2026-12-16',
  projectName: '声学平台二代',
  productModel: 'SW-A200',
  beforeChangeDesc: '旧方案温升偏高',
  afterChangePlan: '切换低内阻 MOSFET',
  rohsCompliant: true,
  rdTestResult: '温升降低 8℃',
  qaTestResult: 'EMC 摸底通过',
  pilotRunQty: 10,
  inventoryPlan: { currentStock: 50, inTransitPo: 20, supplierWip: 10, disposition: '自然切换' },
  involvesCertification: true,
  notifyDepartments: ['研发部', '质量部 (DQE/SQE)'],
  notifyStatus: 'unnotified',
  isHistoricalImport: false,
  reviewNodes: [
    {
      nodeId: 'n_dqe',
      role: 'dqe',
      roleLabel: '质量人员 (DQE)',
      assigneeName: '李质量',
      required: true,
      lockedReason: '质量人员 (DQE) 强制必复核 · 涉及认证变更',
      status: 'pending',
    },
  ],
  createdAt: '2026-12-16T08:00:00.000Z',
  updatedAt: '2026-12-16T08:00:00.000Z',
};

describe('JL-QA-005 V1.5 ECR Frontend Components', () => {
  it('renders PlmEcrBoard with 3 top tabs (<=5 chars), zero native <select>, progress bar and actions', () => {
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

    const tabs = Array.from(container.querySelectorAll('[data-plm-ecr-view-tab]')).map((el) =>
      el.textContent?.replace(/\d+$/, '').trim(),
    );
    expect(tabs).toEqual(['变更申请', '变更审批', '变更通知']);
    for (const label of tabs) {
      expect(label!.length).toBeLessThanOrEqual(5);
    }

    // Zero bare <select>
    expect(container.querySelectorAll('select:not([aria-hidden="true"])').length).toBe(0);
    expect(container.querySelector('[data-plm-auto-notify-badge]')?.textContent).toContain('自动发信：已关闭');

    fireEvent.click(container.querySelector('[data-plm-ecr-open-detail="ECR-2026-0008"]')!);
    expect(onSelectEcr).toHaveBeenCalledWith(SAMPLE_ECR);

    fireEvent.click(container.querySelector('[data-plm-ecr-open-notify="ECR-2026-0008"]')!);
    expect(onOpenNotifyPreview).toHaveBeenCalledWith(SAMPLE_ECR);
  });

  it('shows both original numbers and opens the matching archive by model text in the description', () => {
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
    expect(getAllByText('26000001')).toHaveLength(2);
    rerender(board('demo-1'));
    expect(container.querySelectorAll('[data-plm-ecr-card]')).toHaveLength(1);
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
      <PlmEcrDetailContent
        ecr={SAMPLE_ECR}
        onTransition={vi.fn().mockResolvedValue(undefined)}
        onSignoffNode={onSignoffNode}
      />,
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
  });
});
