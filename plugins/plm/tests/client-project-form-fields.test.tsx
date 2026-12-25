// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { RdProject, RdSnapshotResponse } from '../src/shared/types';
import { CreateProjectWizard } from '../src/client/ipd/CreateProjectWizard';
import { setIpdApiClient } from '../src/client/ipd/ipdEngineApi';
import { ProjectEditDrawer } from '../src/client/components/ProjectEditDrawer';
import { ProjectsView } from '../src/client/components/ProjectsView';
import { ProjectDetailPage } from '../src/client/components/ProjectDetailPage';
import { clearSwrCache } from '../src/client/api/routeCache';
import { chooseOption } from './rd-select';

afterEach(() => {
  cleanup();
  clearSwrCache();
  setIpdApiClient(null);
  vi.restoreAllMocks();
});

const baseProjects: RdProject[] = [
  {
    id: 'PRJ-KEY-1',
    n: '数采公司级重点项目',
    tpl: '产品开发流程',
    st: '开发',
    fin: 0,
    ln: '数采传感',
    lv: '公司级',
    category: '进行中',
    rt: 40,
    up: '2026-12-16',
    tst: 0,
    hasWf: 0,
    ws: null,
    rel: '2026-12-01',
    od: 12,
    source: 'native',
    status: 'open',
    lpdtRoleCode: '陈明',
    lockVersion: 2,
  },
  {
    id: 'PRJ-CLOSED-2',
    n: '声像已结项项目',
    tpl: '产品开发流程',
    st: '发布',
    fin: 0,
    ln: '声像噪声',
    lv: '部门级',
    category: '已结项',
    rt: 100,
    up: '2026-12-16',
    tst: 0,
    hasWf: 0,
    ws: null,
    rel: '2026-11-01',
    od: 30,
    source: 'native',
    status: 'open',
    lpdtRoleCode: '林工',
    lockVersion: 1,
  },
  {
    id: 'PRJ-LEGACY-3',
    n: '存量旧产品线项目',
    tpl: '产品开发流程',
    st: '验证',
    fin: 0,
    ln: '历史旧产线',
    lv: '部门级',
    category: '维护中',
    rt: 60,
    up: '2026-12-16',
    tst: 0,
    hasWf: 0,
    ws: null,
    rel: '2027-06-01',
    od: 0,
    source: 'meegle',
    status: 'open',
    lpdtRoleCode: '周工',
    lockVersion: 3,
  },
];

describe('Issue #171 Client UI: Product Line, Project Manager Combobox, Project Level & Category', () => {
  it('CreateProjectWizard supports 3 product lines, searchable Zero-PII project manager combobox with fallback, level & category defaults', async () => {
    const fakePhone = ['138', '0000', '8000'].join('');
    const fakeEmail = ['leak', 'example.com'].join('@');
    const apiClient = {
      request: vi.fn(async (cfg: { url: string }) => {
        if (cfg.url.includes('ipdEmployeeDirectory')) {
          return {
            data: {
              items: [
                { name: '陈明', source: 'directory' },
                { name: '林工', source: 'directory' },
                { name: fakeEmail, source: 'directory' },
                { name: fakePhone, source: 'directory' },
              ],
              total: 4,
              source: 'directory',
            },
          };
        }
        return { data: {} };
      }),
    };
    const onSubmit = vi.fn(async (input) => ({
      project: {
        workItemId: 'NAT-171-01',
        name: input.name,
        lineName: input.lineName,
        templateKey: input.templateKey,
        templateName: 'PDP',
        source: 'native' as const,
        grade: input.grade,
        planningProductCode: null,
        lpdtRoleCode: input.lpdtRoleCode ?? null,
        stage: '立项',
        status: 'open' as const,
        isKeyProject: input.isKeyProject,
        projectCategory: input.projectCategory,
        plannedReleaseDate: input.plannedReleaseDate ?? null,
        lockVersion: 1,
      },
      nodes: [],
      activeNodeCount: 10,
      tailoredOutNodeCount: 0,
      checklistItemCount: 0,
      auditLog: {
        projectWorkItemId: 'NAT-171-01',
        nodeKey: '__project__',
        action: 'project_created' as const,
        actorUserId: 'u1',
        actorRole: 'PDT经理',
        sourceChannel: 'workbench' as const,
        beforeJson: null,
        afterJson: null,
        idempotencyKey: null,
        createdAt: '2026-12-17T00:00:00Z',
      },
    }));

    render(
      <CreateProjectWizard
        open
        apiClient={apiClient as any}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    // Label changed from PDT 责任角色 -> 项目经理
    expect(screen.queryByText('PDT 责任角色')).toBeNull();
    expect(screen.getByText('项目经理')).toBeTruthy();

    // Fill name
    fireEvent.change(screen.getByTestId('wizard-input-name'), {
      target: { value: '电声异响检测仪 X1' },
    });

    // Product line single-select: choose 电声异响
    await chooseOption(screen.getByTestId('wizard-select-line'), '电声异响');

    // Searchable combobox: open, filter by '林', verify PII stripped & select 林工
    const combo = screen.getByTestId('wizard-select-lpdt');
    fireEvent.focus(combo);
    await waitFor(() => expect(screen.getByTestId('wizard-select-lpdt-listbox')).toBeTruthy());
    expect(screen.queryByText(fakeEmail)).toBeNull();
    expect(screen.queryByText(fakePhone)).toBeNull();

    fireEvent.change(combo, { target: { value: '林' } });
    const option = await screen.findByText('林工');
    fireEvent.mouseDown(option);
    expect((combo as HTMLInputElement).value).toBe('林工');

    // Select 项目等级 = 公司级, keep 项目类别 default = 进行中 (then switch to 维护中)
    await chooseOption(screen.getByTestId('wizard-select-level'), '公司级');
    expect(screen.getByTestId('wizard-select-category').getAttribute('data-value')).toBe('进行中');
    await chooseOption(screen.getByTestId('wizard-select-category'), '维护中');

    // Advance Step 1 -> Step 2 -> Step 3 -> Submit
    fireEvent.click(screen.getByTestId('wizard-btn-next'));
    fireEvent.click(screen.getByTestId('wizard-btn-next'));
    fireEvent.click(screen.getByTestId('wizard-btn-next'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        name: '电声异响检测仪 X1',
        lineName: '电声异响',
        lpdtRoleCode: '林工',
        isKeyProject: true,
        projectCategory: '维护中',
      }),
    );
  });

  it('ProjectEditDrawer smoothly displays legacy product line and submits updated manager, level, and category', async () => {
    const apiClient = {
      request: vi.fn(async (cfg: { url: string; data?: any }) => {
        if (cfg.url.includes('ipdEmployeeDirectory')) {
          return { data: { items: [], total: 0, source: 'empty' } };
        }
        if (cfg.url.includes('ipdProjectUpdate')) {
          return {
            data: {
              project: { workItemId: 'PRJ-LEGACY-3', lockVersion: 4 },
              auditLog: { id: 1 },
              changedFields: ['line_name', 'lpdt_role_code', 'is_key_project', 'project_category'],
            },
          };
        }
        return { data: {} };
      }),
    };
    setIpdApiClient(apiClient as any);
    const onSaved = vi.fn(async () => undefined);

    render(
      <ProjectEditDrawer
        open
        project={baseProjects[2]}
        ipdDetail={null}
        fallbackMembers={['周工', '吴工']}
        onClose={vi.fn()}
        onReloadLatest={vi.fn(async () => undefined)}
        onSaved={onSaved}
      />,
    );

    // Legacy product line displayed smoothly without error
    const lineSelect = screen.getByLabelText('产品线');
    expect(lineSelect.getAttribute('data-value')).toBe('历史旧产线');
    await chooseOption(lineSelect, '声像噪声');

    // Directory is empty -> fallbackMembers ('吴工') shown in combobox
    const managerInput = screen.getByLabelText('项目经理');
    fireEvent.focus(managerInput);
    fireEvent.change(managerInput, { target: { value: '吴' } });
    fireEvent.mouseDown(await screen.findByText('吴工'));

    // Switch 项目等级 -> 公司级 and 项目类别 -> 已结项
    await chooseOption(screen.getByLabelText('项目等级'), '公司级');
    await chooseOption(screen.getByLabelText('项目类别'), '已结项');

    fireEvent.click(screen.getByRole('button', { name: '保存变更' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const updateCall = apiClient.request.mock.calls.find(([c]) => c.url.includes('ipdProjectUpdate'));
    expect(updateCall?.[0].data).toEqual({
      projectId: 'PRJ-LEGACY-3',
      expectedLockVersion: 3,
      lineName: '声像噪声',
      lpdtRoleCode: '吴工',
      isKeyProject: true,
      projectCategory: '已结项',
    });
  });

  it('ProjectsView links 公司级 priority switch/badge and suppresses overdue for 已结项 projects', async () => {
    function Harness() {
      const [rmLevel, setRmLevel] = React.useState<'ALL' | '公司级' | '部门级'>('ALL');
      return (
        <ProjectsView
          projects={baseProjects}
          roadmap={[]}
          workflows={{}}
          projTab="list"
          rmLevel={rmLevel}
          ovTpl="ALL"
          ovShowTest={false}
          onChangeProjTab={vi.fn()}
          onChangeRmLevel={setRmLevel}
          onChangeOvTpl={vi.fn()}
          onChangeOvShowTest={vi.fn()}
          onClickProjectRow={vi.fn()}
        />
      );
    }

    const { container } = render(<Harness />);

    // 公司级 project has company-priority indicator; 进行中 overdue shows 延期 12 天; 已结项 does NOT show 延期 30 天
    await waitFor(() => {
      expect(container.querySelector('[data-open-proj="PRJ-KEY-1"]')?.getAttribute('data-company-priority')).toBe('true');
    });
    expect(screen.getByText('延期 12 天')).toBeTruthy();
    expect(screen.queryByText('延期 30 天')).toBeNull();

    // No standalone 仅看公司级重点 switch; use 公司级重点 preset view -> only PRJ-KEY-1 remains
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^公司级重点/ }));
    await waitFor(() => {
      expect(screen.getByText('数采公司级重点项目')).toBeTruthy();
      expect(screen.queryByText('声像已结项项目')).toBeNull();
      expect(screen.queryByText('存量旧产品线项目')).toBeNull();
    });
  });

  it('ProjectDetailPage displays 项目经理, 公司级重点, 项目类别 and suppresses overdue on 已结项', () => {
    const snapshot: RdSnapshotResponse = {
      today: '2026-12-17',
      fetchedAt: '2026-12-17T00:00:00Z',
      sourceStatus: 'live',
      projects: baseProjects,
      roadmap: [],
      workflows: {},
    };

    const { rerender } = render(
      <ProjectDetailPage
        projectId="PRJ-KEY-1"
        snapshot={snapshot}
        apiClient={null}
        currentUser={{ id: '101', isAdmin: false }}
        canWrite={false}
        onBack={vi.fn()}
        onSwitchProject={vi.fn()}
        onNavigateToPlm={vi.fn()}
      />,
    );

    expect(screen.getByText('项目经理')).toBeTruthy();
    expect(screen.getByText('陈明')).toBeTruthy();
    expect(screen.getByText('公司级重点')).toBeTruthy();
    expect(screen.getByText('进行中')).toBeTruthy();
    expect(screen.getByText('延期 12 天')).toBeTruthy();

    rerender(
      <ProjectDetailPage
        projectId="PRJ-CLOSED-2"
        snapshot={snapshot}
        apiClient={null}
        currentUser={{ id: '101', isAdmin: false }}
        canWrite={false}
        onBack={vi.fn()}
        onSwitchProject={vi.fn()}
        onNavigateToPlm={vi.fn()}
      />,
    );

    expect(screen.getByText('已结项')).toBeTruthy();
    expect(screen.queryByText('延期 30 天')).toBeNull();
  });
});
