// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { WithWorkbenchRole } from './fixtures/workbench-access';
import { ConfigCenter } from '../src/client/admin-config/ConfigCenter';
import { setAccessControlApiClient } from '../src/client/access-control/accessControlApi';
import { defaults } from '../src/server/admin-config/runtime';
import type { IpdTemplate } from '../src/shared/ipd/types';

afterEach(() => {
  cleanup();
  setAccessControlApiClient(null);
});

function sampleTemplate(): IpdTemplate {
  return {
    templateKey: 'std_pdp',
    name: '标准产品开发流程',
    category: 'PDP',
    version: 'v1.0',
    isActive: true,
    phases: [
      { key: 'charter', label: '立项阶段', order: 10 },
      { key: 'develop', label: '开发阶段', order: 20 },
    ],
    lanes: [{ key: 'gate', label: '评审', order: 10 }],
    nodes: [
      {
        nodeKey: 'n_evt',
        code: 'TR4A',
        name: 'EVT 样机验证',
        phaseKey: 'develop',
        phaseLabel: '开发阶段',
        laneKey: 'gate',
        nodeType: 'gate',
        ownerRole: 'rd_pmo',
        order: 10,
        mandatoryGrades: ['S', 'A'],
        preReviewStage: 'EVT',
        predecessors: [],
        successors: [],
      },
    ],
    deliverables: [{
      key: 'evt_doc', stage: 'EVT', sortOrder: 1, name: '样机评审结论', isRequired: true,
      suggestedArtifactKind: 'document', deliveryTiming: 'post_review_auto_archive',
    }],
    criteria: [
      {
        itemKey: 'evt_emc_01',
        stage: 'EVT',
        sortOrder: 10,
        title: 'EMC 预扫通过',
        isVeto: true,
        checkMode: 'ai_doc',
        relatedDocs: [],
        criteriaPrompt: '核查 EMC 预扫报告',
        nodeKey: 'n_evt',
      },
    ],
    guardrails: [],
    maxRegularFailBeforeBlock: 3,
    lockVersion: 2,
  };
}

describe('ConfigCenter governance and policy matrix tabs', () => {
  it('allows system admin to operate all 6 tabs including 研发治理 and 策略矩阵 and disables rd_viewer write checkboxes', async () => {
    const settings = defaults();
    const tpl = sampleTemplate();
    const request = vi.fn(async (req: { url: string; method?: string; data?: any }) => {
      if (req.url === 'plmWorkbench:adminConfigList') {
        return {
          data: {
            settings,
            versions: {
              ipd_ai_prereview_policy: 2,
              escalation_policy: 1,
              mcp_role_policy: 3,
              sap_material_types: 4,
              gtm_policy: 5,
            },
            counts: {},
            history: [],
            protectedOptions: {},
          },
        };
      }
      if (req.url === 'plmWorkbench:ipdTemplateAdminList') {
        return { data: [tpl] };
      }
      if (req.url === 'plmWorkbench:ipdTemplateAdminSave') {
        return { data: { ...req.data, lockVersion: (req.data.lockVersion ?? 0) + 1 } };
      }
      if (req.url === 'plmWorkbench:adminConfigChange') {
        return { data: { version: (req.data.version ?? 0) + 1 } };
      }
      throw new Error('Unexpected action: ' + req.url);
    });
    setAccessControlApiClient({ request } as any);

    render(
      <WithWorkbenchRole role="rd_builder">
        <ConfigCenter />
      </WithWorkbenchRole>,
    );

    await screen.findByLabelText('台账预览');
    const allTabs = screen.getAllByRole('tab').map(el => el.textContent);
    expect(allTabs).toEqual(['台账列配置', '下拉字典', '变更回退', '物料分类', '研发治理', '策略矩阵']);

    // Switch to 研发治理
    fireEvent.click(screen.getByRole('tab', { name: '研发治理' }));
    const aiSection = await screen.findByLabelText('AI 自动预勾与预审策略');
    const includeVetoRadio = within(aiSection).getByDisplayValue('include_veto') as HTMLInputElement;
    // vetoAlwaysManual defaults to true, so include_veto must be disabled
    expect(includeVetoRadio.disabled).toBe(true);

    // Disable vetoAlwaysManual -> include_veto becomes enabled, then re-enable -> auto-switches away from include_veto
    const vetoSwitch = within(aiSection).getByLabelText('一票否决项强制人工勾选');
    fireEvent.click(vetoSwitch);
    expect(includeVetoRadio.disabled).toBe(false);
    fireEvent.click(includeVetoRadio);
    expect(includeVetoRadio.checked).toBe(true);
    fireEvent.click(vetoSwitch);
    expect(includeVetoRadio.disabled).toBe(true);
    expect(includeVetoRadio.checked).toBe(false);

    // Save escalation policy with default compliance_cert 90/30/7
    const escSection = screen.getByLabelText('催办分级提前期配置');
    expect((await within(escSection).findByLabelText('合规认证预警天数') as HTMLInputElement).value).toBe('90');
    expect((within(escSection).getByLabelText('合规认证超期天数') as HTMLInputElement).value).toBe('30');
    expect((within(escSection).getByLabelText('合规认证升级天数') as HTMLInputElement).value).toBe('7');
    fireEvent.change(within(escSection).getByLabelText('研发任务预警天数'), { target: { value: '5' } });
    fireEvent.click(within(escSection).getByRole('button', { name: '保存催办策略' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:adminConfigChange',
      method: 'POST',
      data: expect.objectContaining({
        module: 'escalation_policy',
        action: 'save',
        version: 1,
        value: expect.objectContaining({
          task: expect.objectContaining({ warningDays: 5 }),
          compliance_cert: { warningDays: 90, overdueDays: 30, escalationDays: 7 },
        }),
      }),
    })));

    // Switch to 策略矩阵
    fireEvent.click(screen.getByRole('tab', { name: '策略矩阵' }));
    const mcpSection = await screen.findByLabelText('MCP 工具与角色权限矩阵');

    // rd_viewer is enabled on read_tools, strictly disabled on 3 write/governance groups
    expect((await within(mcpSection).findByLabelText('只读查询 rd_viewer') as HTMLInputElement).disabled).toBe(false);
    expect((within(mcpSection).getByLabelText('起草写入 rd_viewer') as HTMLInputElement).disabled).toBe(true);
    expect((within(mcpSection).getByLabelText('预审回写 rd_viewer') as HTMLInputElement).disabled).toBe(true);
    expect((within(mcpSection).getByLabelText('系统治理 rd_viewer') as HTMLInputElement).disabled).toBe(true);

    // Toggle ipd_agent on 预审回写 and allowPersonalKeyDirectWrite, then save
    fireEvent.click(within(mcpSection).getByLabelText('预审回写 ipd_agent'));
    fireEvent.click(within(mcpSection).getByLabelText('允许个人密钥直提写操作'));
    fireEvent.click(within(mcpSection).getByRole('button', { name: '保存权限矩阵' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:adminConfigChange',
      method: 'POST',
      data: expect.objectContaining({
        module: 'mcp_role_policy',
        action: 'save',
        version: 3,
        value: expect.objectContaining({
          allowPersonalKeyDirectWrite: true,
          toolGroupRoles: expect.objectContaining({
            prereview_write_tools: expect.arrayContaining(['rd_builder', 'admin', 'root', 'rd_pmo', 'ipd_agent']),
          }),
        }),
      }),
    })));

    // Verify SAP 9001-9012 pure single-value headers (no slash) and save
    const sapSection = screen.getByLabelText('SAP 物料类型 9001–9012 统一配置');
    const sapHeaders = (await within(sapSection).findAllByRole('columnheader')).map(h => h.textContent?.trim());
    expect(sapHeaders).toEqual(['编码', '名称', '整机', '可清洗', 'BOM分组', '预编码前缀', '启用']);
    expect(sapHeaders.every(h => !h?.includes('/'))).toBe(true);
    fireEvent.click(within(sapSection).getByRole('button', { name: '保存物料类型' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:adminConfigChange',
      data: expect.objectContaining({ module: 'sap_material_types', action: 'save', version: 4 }),
    })));

    // Verify GTM $APPEALS default P label and save
    const gtmSection = screen.getByLabelText('上市增长与 $APPEALS 配置');
    expect((within(gtmSection).getByLabelText('APPEALS performance') as HTMLInputElement).value).toBe(
      'P 核心性能指标 (Performance)',
    );
    fireEvent.change(within(gtmSection).getByLabelText('货架晋升单数阈值'), { target: { value: '5' } });
    fireEvent.click(within(gtmSection).getByRole('button', { name: '保存上市配置' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:adminConfigChange',
      data: expect.objectContaining({
        module: 'gtm_policy',
        action: 'save',
        version: 5,
        value: expect.objectContaining({ lighthouseThreshold: 5 }),
      }),
    })));
  });

  it('lands rd_pmo directly on 研发治理 only, hides 策略矩阵, and saves AI policy and IPD template', async () => {
    const full = defaults();
    const tpl = sampleTemplate();
    const request = vi.fn(async (req: { url: string; method?: string; data?: any }) => {
      if (req.url === 'plmWorkbench:adminConfigList') {
        return {
          data: {
            settings: {
              ipd_ai_prereview_policy: full.ipd_ai_prereview_policy,
              escalation_policy: full.escalation_policy,
            },
            versions: { ipd_ai_prereview_policy: 7, escalation_policy: 2 },
            counts: {},
            history: [],
            protectedOptions: {},
          },
        };
      }
      if (req.url === 'plmWorkbench:ipdTemplateAdminList') {
        return { data: [tpl] };
      }
      if (req.url === 'plmWorkbench:ipdTemplateAdminSave') {
        return { data: { ...req.data, lockVersion: (req.data.lockVersion ?? 0) + 1 } };
      }
      if (req.url === 'plmWorkbench:adminConfigChange') {
        return { data: { version: (req.data.version ?? 0) + 1 } };
      }
      throw new Error('Unexpected action: ' + req.url);
    });
    setAccessControlApiClient({ request } as any);

    render(
      <WithWorkbenchRole role="rd_pmo">
        <ConfigCenter />
      </WithWorkbenchRole>,
    );

    const aiSection = await screen.findByLabelText('AI 自动预勾与预审策略');
    const visibleTabs = screen.getAllByRole('tab').map(el => el.textContent);
    expect(visibleTabs).toEqual(['研发治理']);
    expect(screen.queryByRole('tab', { name: '策略矩阵' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '台账列配置' })).toBeNull();

    // Update threshold and save AI precheck policy
    fireEvent.change(within(aiSection).getByLabelText('常规不通过阻断阈值'), { target: { value: '4' } });
    fireEvent.click(within(aiSection).getByRole('button', { name: '保存预审策略' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:adminConfigChange',
      method: 'POST',
      data: expect.objectContaining({
        module: 'ipd_ai_prereview_policy',
        action: 'save',
        version: 7,
        value: expect.objectContaining({ maxRegularFailBeforeBlock: 4 }),
      }),
    })));

    // Add a criterion to the IPD template and save
    const tplSection = screen.getByLabelText('IPD 流程模板与评审要素管理');
    await within(tplSection).findByDisplayValue('EMC 预扫通过');
    fireEvent.click(within(tplSection).getByLabelText('本产线负责人可发起评审'));
    fireEvent.click(within(tplSection).getByLabelText('样机评审结论会后自动归档'));
    fireEvent.change(within(tplSection).getByLabelText('新增要素标题'), { target: { value: '安规耐压复测通过' } });
    fireEvent.click(within(tplSection).getByLabelText('新增要素一票否决'));
    fireEvent.click(within(tplSection).getByRole('button', { name: '新增要素' }));
    fireEvent.change(within(tplSection).getByLabelText('模板级阻断阈值'), { target: { value: '2' } });
    fireEvent.click(within(tplSection).getByRole('button', { name: '保存流程模板' }));

    await waitFor(() => expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'plmWorkbench:ipdTemplateAdminSave',
      method: 'POST',
      data: expect.objectContaining({
        templateKey: 'std_pdp',
        reviewInitiatorPolicy: expect.objectContaining({ allowLineOwner: false, allowProjectOwner: true }),
        deliverables: [expect.objectContaining({ deliveryTiming: 'pre_review_required' })],
        maxRegularFailBeforeBlock: 2,
        criteria: expect.arrayContaining([
          expect.objectContaining({ title: '安规耐压复测通过', isVeto: true, nodeKey: 'n_evt' }),
        ]),
      }),
    })));
  });

  it('blocks rd_member and rd_viewer from accessing ConfigCenter without issuing API calls', () => {
    const request = vi.fn();
    setAccessControlApiClient({ request } as any);

    for (const role of ['rd_member', 'rd_viewer'] as const) {
      render(
        <WithWorkbenchRole role={role}>
          <ConfigCenter />
        </WithWorkbenchRole>,
      );
      expect(screen.getByRole('alert').textContent).toContain('无配置管理权限');
      expect(screen.queryAllByRole('tab')).toHaveLength(0);
      cleanup();
    }
    expect(request).not.toHaveBeenCalled();
  });
});
